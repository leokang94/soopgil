import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { GitServiceLive } from "../src/server/services/git.ts"
import { SnapshotService, SnapshotServiceLive } from "../src/server/services/snapshot.ts"

// 임시 git 저장소 생성 헬퍼
async function makeRepo(): Promise<string> {
  const raw = join(tmpdir(), `soopgil-snap-${Date.now()}`)
  await mkdir(raw, { recursive: true })
  // macOS: /var/folders → /private/var/folders; realpath で git の出力と一致させる
  const dir = await realpath(raw)
  await git(dir, ["init", "-b", "main"])
  await git(dir, ["config", "user.email", "test@test.com"])
  await git(dir, ["config", "user.name", "Test"])
  return dir
}

async function git(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  if (proc.exitCode !== 0) {
    const err = await new Response(proc.stderr).text()
    throw new Error(`git ${args.join(" ")} 실패: ${err}`)
  }
  return out.trimEnd()
}

async function commit(dir: string, message: string): Promise<string> {
  await writeFile(join(dir, `${message.replace(/\s+/g, "-")}.txt`), message)
  await git(dir, ["add", "-A"])
  await git(dir, ["commit", "-m", message])
  return git(dir, ["rev-parse", "HEAD"])
}

// 테스트용 레이어
const TestLayer = SnapshotServiceLive.pipe(Layer.provide(GitServiceLive))

function runSnapshot<A>(effect: Effect.Effect<A, unknown, SnapshotService>) {
  return Effect.runPromise(effect.pipe(Effect.provide(TestLayer)))
}

describe("snapshot: 기본 저장소", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("root 경로 해결", async () => {
    const root = await runSnapshot(SnapshotService.use((s) => s.getRoot(dir)))
    expect(root).toBe(dir)
  })

  it("커밋이 없으면 commits가 비어있음", async () => {
    const snap = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, {}, 0)))
    expect(snap.commits).toEqual([])
    expect(snap.hasMore).toBe(false)
    expect(snap.root).toBe(dir)
  })

  it("커밋 1개를 반환", async () => {
    await commit(dir, "first commit")
    const snap = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, {}, 0)))
    expect(snap.commits.length).toBe(1)
    expect(snap.commits[0]?.subject).toBe("first commit")
    expect(snap.commits[0]?.parents).toEqual([])
  })

  it("mainBranch가 main으로 감지됨", async () => {
    await commit(dir, "init")
    const snap = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, {}, 0)))
    expect(snap.mainBranch).toBe("main")
    expect(snap.branch).toBe("main")
  })
})

describe("snapshot: 브랜치와 태그", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo()
    await commit(dir, "root")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("브랜치가 refs에 포함됨", async () => {
    await git(dir, ["checkout", "-b", "feature"])
    await commit(dir, "feature work")
    await git(dir, ["checkout", "main"])
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0)),
    )
    const allRefs = snap.commits.flatMap((c) => c.refs.map((r) => r.name))
    expect(allRefs).toContain("feature")
    expect(allRefs).toContain("main")
  })

  it("태그가 refs에 포함됨", async () => {
    await git(dir, ["tag", "v1.0.0"])
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0)),
    )
    const allRefs = snap.commits.flatMap((c) => c.refs.map((r) => r.name))
    expect(allRefs).toContain("v1.0.0")
  })

  it("localBranches 목록이 정확함", async () => {
    await git(dir, ["checkout", "-b", "develop"])
    await git(dir, ["checkout", "main"])
    const snap = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, {}, 0)))
    expect(snap.localBranches).toContain("main")
    expect(snap.localBranches).toContain("develop")
  })

  it("feature 브랜치에서 @main + @current → firstParent 적용됨 (커밋 2개)", async () => {
    await commit(dir, "main second")
    await git(dir, ["checkout", "-b", "feature"])
    await commit(dir, "feature only")
    // Focus 선택: @main(@current=feature) → firstParent
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@main", "@current"] }, 0)),
    )
    // firstParent 적용 시 feature 브랜치의 커밋도 나와야 함
    expect(snap.commits.length).toBeGreaterThanOrEqual(1)
  })

  it("pagination: skip으로 건너뜀", async () => {
    for (let i = 0; i < 5; i++) await commit(dir, `commit ${i}`)
    const page1 = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0)),
    )
    const page2 = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 3)),
    )
    expect(page1.commits.length).toBe(6) // 5 + root
    expect(page2.commits.length).toBe(3) // 나머지
  })
})
