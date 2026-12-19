import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { ChangesService, ChangesServiceLive } from "../src/server/services/changes.ts"
import { GitServiceLive } from "../src/server/services/git.ts"
import type { ChangesTarget } from "../src/shared/changes.ts"
import { hunkPatch, parseDiff } from "../src/shared/diff.ts"

const layer = ChangesServiceLive.pipe(Layer.provide(GitServiceLive))
const svc = <A, E>(f: (s: ChangesService["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(ChangesService.use(f).pipe(Effect.provide(layer)))
// 실패를 값으로 — 상태 코드까지 확인한다
const fail = <A, E>(f: (s: ChangesService["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(ChangesService.use(f).pipe(Effect.flip, Effect.provide(layer)))

const WORKING: ChangesTarget = { kind: "working" }
let dir: string

async function git(...args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(proc.stdout).text()
  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text())
  return out.trim()
}
const put = (path: string, text: string) => writeFile(join(dir, path), text)
async function commitAll(message: string): Promise<string> {
  await git("add", "-A")
  await git("commit", "-qm", message)
  return git("rev-parse", "HEAD")
}
const filesOf = async (target: ChangesTarget) =>
  (await svc((s) => s.snapshot(dir, target))).files.map((f) => [
    f.group,
    f.status,
    f.path,
    f.oldPath,
  ])

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "soopgil-changes-")))
  await git("init", "-q", "-b", "main")
  await git("config", "user.email", "t@t")
  await git("config", "user.name", "t")
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("snapshot", () => {
  it("working: staged rename·unstaged 수정·untracked 줄 수·conflict 를 그룹별로", async () => {
    await put("a.txt", "a\n")
    await put("old.txt", "same content here\n")
    await commitAll("init")
    await git("mv", "old.txt", "new.txt")
    await put("a.txt", "a\nb\n")
    await put("u.txt", "1\n2\n3\n")
    const snap = await svc((s) => s.snapshot(dir, WORKING))
    expect(snap.title).toBe("Working tree")
    expect(snap.files.map((f) => [f.group, f.status, f.path, f.oldPath, f.added])).toEqual([
      ["staged", "R", "new.txt", "old.txt", 0],
      ["unstaged", "M", "a.txt", undefined, 1],
      ["untracked", "?", "u.txt", undefined, 3],
    ])
  })

  it("working: 머지 충돌 파일은 conflict 그룹", async () => {
    await put("c.txt", "base\n")
    await commitAll("base")
    await git("switch", "-qc", "side")
    await put("c.txt", "side\n")
    await commitAll("side")
    await git("switch", "-q", "main")
    await put("c.txt", "main\n")
    await commitAll("main")
    await git("merge", "side").catch(() => {})
    expect(await filesOf(WORKING)).toEqual([["conflict", "U", "c.txt", undefined]])
  })

  it("commit: root commit 은 empty tree 와, 이후 commit 은 first parent 와 비교", async () => {
    await put("a.txt", "a\n")
    const root = await commitAll("root")
    await put("b.png", "png")
    const second = await commitAll("second")
    const rootSnap = await svc((s) => s.snapshot(dir, { kind: "commit", rev: root }))
    expect(rootSnap.files.map((f) => f.path)).toEqual(["a.txt"])
    const snap = await svc((s) => s.snapshot(dir, { kind: "commit", rev: "HEAD" }))
    expect([snap.title, snap.base, snap.head]).toEqual(["second", root, second])
    expect(snap.files.map((f) => [f.group, f.status, f.path, f.image])).toEqual([
      ["commit", "A", "b.png", true],
    ])
  })

  it("range: a..b 와 a...b(merge-base 기준)", async () => {
    await put("a.txt", "a\n")
    await commitAll("base")
    await git("switch", "-qc", "feat")
    await put("f.txt", "f\n")
    await commitAll("feat")
    await git("switch", "-q", "main")
    await put("m.txt", "m\n")
    await commitAll("main")
    const two = await filesOf({ kind: "range", from: "main", to: "feat", mergeBase: false })
    expect(two).toEqual([
      ["commit", "A", "f.txt", undefined],
      ["commit", "D", "m.txt", undefined],
    ])
    const three = await filesOf({ kind: "range", from: "main", to: "feat", mergeBase: true })
    expect(three).toEqual([["commit", "A", "f.txt", undefined]])
  })

  it("없는 rev 는 400", async () => {
    await put("a.txt", "a\n")
    await commitAll("init")
    const e = await fail((s) => s.snapshot(dir, { kind: "commit", rev: "nope" }))
    expect(e.status).toBe(400)
  })
})

describe("diff·blob", () => {
  beforeEach(async () => {
    await put("a.txt", "a\n")
    await put("img.png", "OLD")
    await commitAll("init")
  })

  it("그룹별 patch: staged·unstaged·untracked", async () => {
    await put("a.txt", "a\nstaged\n")
    await git("add", "a.txt")
    await put("a.txt", "a\nstaged\nworktree\n")
    await put("n.txt", "new\n")
    const d = (group: "staged" | "unstaged" | "untracked", path: string) =>
      svc((s) => s.diff(dir, WORKING, { group, path }, 3))
    expect((await d("staged", "a.txt")).patch).toContain("+staged")
    expect((await d("staged", "a.txt")).patch).not.toContain("+worktree")
    expect((await d("unstaged", "a.txt")).patch).toContain("+worktree")
    expect((await d("untracked", "n.txt")).patch).toContain("+new")
  })

  it("큰 파일은 잘라서 truncated", async () => {
    await put("big.txt", `${Array.from({ length: 8000 }, (_, i) => `line ${i}`).join("\n")}\n`)
    const d = await svc((s) => s.diff(dir, WORKING, { group: "untracked", path: "big.txt" }, 3))
    expect(d.truncated).toBe(true)
    expect(d.patch.split("\n").length).toBeLessThanOrEqual(5101)
  })

  it("이미지 old/new 바이트", async () => {
    await put("img.png", "NEW")
    const side = async (s: "old" | "new") =>
      new TextDecoder().decode(
        (await svc((c) => c.blob(dir, WORKING, { group: "unstaged", path: "img.png" }, s)))!,
      )
    expect([await side("old"), await side("new")]).toEqual(["OLD", "NEW"])
    const added = await svc((c) =>
      c.blob(dir, WORKING, { group: "untracked", path: "img.png" }, "old"),
    )
    expect(added).toBeNull()
  })

  it("저장소 밖 경로는 거절", async () => {
    const e = await fail((s) => s.diff(dir, WORKING, { group: "unstaged", path: "../x" }, 3))
    expect(e.status).toBe(400)
  })
})

describe("mutations", () => {
  beforeEach(async () => {
    await put("a.txt", `${Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n")}\n`)
    await put("r.txt", "rename me please\n")
    await commitAll("init")
  })

  it("stage·unstage 파일", async () => {
    await put("a.txt", "x\n")
    await svc((s) => s.stage(dir, ["a.txt"]))
    expect(await git("diff", "--cached", "--name-only")).toBe("a.txt")
    await svc((s) => s.unstage(dir, ["a.txt"]))
    expect(await git("diff", "--cached", "--name-only")).toBe("")
  })

  it("hunk 하나를 apply 로 stage 했다가 reverse 로 unstage", async () => {
    const lines = (await readFile(join(dir, "a.txt"), "utf8")).split("\n")
    lines[1] = "ONE"
    lines[18] = "TWO"
    await put("a.txt", lines.join("\n"))
    const { patch } = await svc((s) =>
      s.diff(dir, WORKING, { group: "unstaged", path: "a.txt" }, 3),
    )
    const hunk = parseDiff(patch).find((r) => r.kind === "hunk")!.hunk!
    await svc((s) => s.apply(dir, hunkPatch(patch, hunk), false))
    const cached = await git("diff", "--cached", "--no-color")
    expect(cached).toContain("+ONE")
    expect(cached).not.toContain("TWO")
    const staged = await svc((s) => s.diff(dir, WORKING, { group: "staged", path: "a.txt" }, 3))
    const stagedHunk = parseDiff(staged.patch).find((r) => r.kind === "hunk")!.hunk!
    await svc((s) => s.apply(dir, hunkPatch(staged.patch, stagedHunk), true))
    expect(await git("diff", "--cached")).toBe("")
  })

  it("discard: 수정·staged 추가·staged rename·untracked", async () => {
    await put("a.txt", "changed\n")
    await put("added.txt", "x\n")
    await git("add", "added.txt")
    await git("mv", "r.txt", "moved.txt")
    await put("junk.txt", "j\n")
    await svc((s) =>
      s.discard(dir, [
        { group: "unstaged", path: "a.txt", status: "M" },
        { group: "staged", path: "added.txt", status: "A" },
        { group: "staged", path: "moved.txt", oldPath: "r.txt", status: "R" },
        { group: "untracked", path: "junk.txt", status: "?" },
      ]),
    )
    expect(await git("status", "--porcelain")).toBe("")
  })

  it("commit: 빈 메시지는 400, 성공하면 새 HEAD sha", async () => {
    await put("a.txt", "c\n")
    await git("add", "a.txt")
    expect((await fail((s) => s.commit(dir, "  "))).status).toBe(400)
    const sha = await svc((s) => s.commit(dir, "msg"))
    expect(sha).toBe(await git("rev-parse", "HEAD"))
  })

  it("worktree 최상위가 아닌 root 와 밖을 가리키는 경로는 거절", async () => {
    expect((await fail((s) => s.stage(join(dir, ".git"), ["a.txt"]))).status).toBe(400)
    expect((await fail((s) => s.stage(dir, ["../a.txt"]))).status).toBe(400)
  })
})
