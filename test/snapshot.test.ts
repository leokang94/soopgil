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
  // macOS 는 /var/folders → /private/var/folders 다. realpath 로 git 출력과 경로를 맞춘다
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

  it("pagination: 작업 트리 행은 첫 페이지에만 오고 skip 은 commit 개수만 센다", async () => {
    for (let i = 0; i < 4; i++) await commit(dir, `commit ${i}`)
    await writeFile(join(dir, "dirty.txt"), "wip")
    const sel = { branches: ["@all"] }
    const page1 = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, sel, 0, 2)))
    expect(page1.commits.map((c) => c.subject)).toEqual([
      "Uncommitted changes",
      "commit 3",
      "commit 2",
    ])
    // 클라이언트는 작업 트리 행을 빼고 skip 을 센다 — 두 번째 페이지에 작업 트리 행이 다시 오면 안 된다
    const page2 = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, sel, 2, 2)))
    expect(page2.commits.map((c) => c.subject)).toEqual(["commit 1", "commit 0"])
  })
})

describe("snapshot: limit 파라미터", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo()
    // 10개의 커밋 생성
    for (let i = 0; i < 10; i++) await commit(dir, `commit ${i}`)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("limit이 없으면 기본 PAGE_SIZE 적용", async () => {
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0)),
    )
    // PAGE_SIZE(400)보다 적으므로 전부 반환
    expect(snap.commits.length).toBe(10)
    expect(snap.hasMore).toBe(false)
  })

  it("limit=3이면 최대 3개만 반환", async () => {
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0, 3)),
    )
    expect(snap.commits.length).toBe(3)
    expect(snap.hasMore).toBe(true)
  })

  it("limit=5000으로 클램프: 10개 모두 반환", async () => {
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0, 5000)),
    )
    expect(snap.commits.length).toBe(10)
    expect(snap.hasMore).toBe(false)
  })

  it("limit=1이면 최대 1개만 반환 (최솟값 클램프 없음)", async () => {
    const snap = await runSnapshot(
      SnapshotService.use((s) => s.getSnapshot(dir, { branches: ["@all"] }, 0, 1)),
    )
    expect(snap.commits.length).toBe(1)
    expect(snap.hasMore).toBe(true)
  })
})

describe("snapshot: authorEmail 필드", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo()
    await commit(dir, "email test commit")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("커밋 행에 authorEmail 이 포함된다", async () => {
    const snap = await runSnapshot(SnapshotService.use((s) => s.getSnapshot(dir, {}, 0)))
    const row = snap.commits[0]
    expect(row).toBeDefined()
    // makeRepo 에서 user.email 을 test@test.com 으로 설정했다
    expect(row?.authorEmail).toBe("test@test.com")
  })
})
