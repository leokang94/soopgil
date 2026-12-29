import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import {
  CommitDetailService,
  CommitDetailServiceLive,
} from "../src/server/services/commit-detail.ts"
import { GitServiceLive } from "../src/server/services/git.ts"

async function makeRepo(): Promise<string> {
  const raw = join(tmpdir(), `soopgil-cd-${Date.now()}`)
  await mkdir(raw, { recursive: true })
  const dir = await realpath(raw)
  await git(dir, ["init", "-b", "main"])
  await git(dir, ["config", "user.email", "test@test.com"])
  await git(dir, ["config", "user.name", "Test User"])
  return dir
}

async function git(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  if (proc.exitCode !== 0) {
    const err = await new Response(proc.stderr).text()
    throw new Error(`git ${args.join(" ")} failed: ${err}`)
  }
  return out.trimEnd()
}

async function commit(dir: string, message: string): Promise<string> {
  await writeFile(join(dir, `${message.replace(/\s+/g, "-")}.txt`), message)
  await git(dir, ["add", "-A"])
  await git(dir, ["commit", "-m", message])
  return git(dir, ["rev-parse", "HEAD"])
}

const TestLayer = CommitDetailServiceLive.pipe(Layer.provide(GitServiceLive))

function run<A>(effect: Effect.Effect<A, unknown, CommitDetailService>) {
  return Effect.runPromise(effect.pipe(Effect.provide(TestLayer)))
}

describe("commit-detail: 단순 커밋", () => {
  let dir: string
  let hash: string

  beforeEach(async () => {
    dir = await makeRepo()
    hash = await commit(dir, "first commit")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("hash·shortHash·subject 가 채워진다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    expect(detail.hash).toBe(hash)
    expect(detail.shortHash).toBe(hash.slice(0, 7))
    expect(detail.subject).toBe("first commit")
  })

  it("authorEmail 이 채워진다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    expect(detail.authorEmail).toBe("test@test.com")
    expect(detail.author).toBe("Test User")
  })

  it("parents 가 비어있다 (첫 커밋)", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    expect(detail.parents).toEqual([])
  })
})

describe("commit-detail: 본문이 여러 줄인 커밋", () => {
  let dir: string
  let hash: string

  beforeEach(async () => {
    dir = await makeRepo()
    // -m 두 번 사용하면 subject + body 로 분리된다
    await writeFile(join(dir, "file.txt"), "hello")
    await git(dir, ["add", "-A"])
    await git(dir, ["commit", "-m", "feat: subject line", "-m", "body line 1\nbody line 2"])
    hash = await git(dir, ["rev-parse", "HEAD"])
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("subject 와 body 가 분리된다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    expect(detail.subject).toBe("feat: subject line")
    expect(detail.body).toContain("body line 1")
    expect(detail.body).toContain("body line 2")
  })
})

describe("commit-detail: merge 커밋 (부모 2개)", () => {
  let dir: string
  let mergeHash: string

  beforeEach(async () => {
    dir = await makeRepo()
    const p1 = await commit(dir, "base")
    await git(dir, ["checkout", "-b", "feature"])
    await commit(dir, "feature work")
    await git(dir, ["checkout", "main"])
    await git(dir, ["merge", "--no-ff", "-m", "merge feature", "feature"])
    mergeHash = await git(dir, ["rev-parse", "HEAD"])
    void p1
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("parents 가 2개다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, mergeHash)))
    expect(detail.parents.length).toBe(2)
  })
})

describe("commit-detail: ref 수집 (tag·branch)", () => {
  let dir: string
  let hash: string

  beforeEach(async () => {
    dir = await makeRepo()
    hash = await commit(dir, "tagged commit")
    await git(dir, ["tag", "v1.0.0"])
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("태그 ref 가 포함된다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    const tagRef = detail.refs.find((r) => r.type === "tag")
    expect(tagRef).toBeDefined()
    expect(tagRef?.name).toBe("v1.0.0")
  })

  it("브랜치 ref 가 포함된다", async () => {
    const detail = await run(CommitDetailService.use((s) => s.getDetail(dir, hash)))
    const branchRef = detail.refs.find((r) => r.type === "branch")
    expect(branchRef).toBeDefined()
    expect(branchRef?.name).toBe("main")
  })
})

describe("commit-detail: 없는 rev", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo()
    await commit(dir, "init")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("존재하지 않는 rev 는 GitError 를 발생시킨다", async () => {
    const effect = CommitDetailService.use((s) =>
      s.getDetail(dir, "0000000000000000000000000000000000000000"),
    )
    await expect(Effect.runPromise(effect.pipe(Effect.provide(TestLayer)))).rejects.toThrow()
  })
})
