import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  contextByOldLine,
  type DiffRow,
  expandRows,
  findMatches,
  hunkPatch,
  markMatches,
  mergeParts,
  parseDiff,
  splitRows,
} from "../src/shared/diff.ts"
import { makeComment, makeFileComment, reviewMessage, selectRange } from "../src/shared/review.ts"

const PATCH = `diff --git a/a.ts b/a.ts
index 1111111..2222222 100644
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,3 @@
 const a = 1
-const b = 2
+const b = 3
 const c = 4
@@ -10,2 +10,3 @@ function f() {
 x
+y
 z
\\ No newline at end of file
`

describe("parseDiff", () => {
  it("boilerplate 를 빼고 줄 번호·hunk·inline 변경을 매긴다", () => {
    const rows = parseDiff(PATCH)
    expect(rows.map((r) => r.kind)).toEqual([
      "hunk",
      "context",
      "del",
      "add",
      "context",
      "hunk",
      "context",
      "add",
      "context",
      "meta",
    ])
    const del = rows[2]!
    const add = rows[3]!
    expect([del.oldLine, del.newLine, add.oldLine, add.newLine]).toEqual([2, null, null, 2])
    expect(del.parts.filter((p) => p.changed).map((p) => p.text)).toEqual(["2"])
    expect(add.parts.filter((p) => p.changed).map((p) => p.text)).toEqual(["3"])
    expect(rows[7]!.newLine).toBe(11)
    expect(rows[9]!.hunk).toBe("h:10:2:10:3")
  })

  it("maxRows 를 넘으면 truncated 행 하나로 끝난다", () => {
    const rows = parseDiff(PATCH, 3)
    expect(rows).toHaveLength(4)
    expect(rows[3]!.kind).toBe("truncated")
  })
})

describe("expandRows", () => {
  // 1..30 줄 파일, 15 번째 줄만 바뀜
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
  const unified = (context: number) => {
    const from = Math.max(1, 15 - context)
    const to = Math.min(30, 15 + context)
    const body: string[] = []
    for (let n = from; n <= to; n++) {
      if (n === 15) body.push(`-${lines[n - 1]}`, "+changed")
      else body.push(` ${lines[n - 1]}`)
    }
    const count = to - from + 1
    return `@@ -${from},${count} +${from},${count} @@\n${body.join("\n")}\n`
  }

  it("전체 diff 전에는 위·아래 expander 만 보이고, 펼치면 숨은 줄이 hunk 에 붙는다", () => {
    const base = parseDiff(unified(3))
    const before = expandRows(base, new Map(), null)
    expect(before[0]!.id).toBe("expand:up:h:12:7:12:7")
    expect(before.at(-1)!.id).toBe("expand:down:h:12:7:12:7")

    const full = contextByOldLine(parseDiff(unified(999)))
    const after = expandRows(base, new Map([["h:12:7:12:7", { up: 5, down: 30 }]]), full)
    const revealedUp = after.filter((r) => r.id.startsWith("x:") && (r.oldLine ?? 0) < 12)
    expect(revealedUp.map((r) => r.oldLine)).toEqual([7, 8, 9, 10, 11])
    expect(after[0]!.text).toBe("↕ Show 6 hidden lines")
    // 아래쪽은 모두 펼쳐 expander 가 사라진다
    expect(after.at(-1)!.oldLine).toBe(30)
  })
})

describe("splitRows", () => {
  it("del/add 묶음을 줄끼리 짝짓고 남는 쪽은 비운다", () => {
    const rows = parseDiff("@@ -1,3 +1,2 @@\n a\n-b\n-c\n+B\n")
    const split = splitRows(rows)
    expect(split.map((s) => [s.full?.kind, s.left?.text, s.right?.text])).toEqual([
      ["hunk", undefined, undefined],
      [undefined, "a", "a"],
      [undefined, "b", "B"],
      [undefined, "c", undefined],
    ])
  })
})

describe("search / syntax 병합", () => {
  it("smartcase: 소문자 쿼리는 대소문자 무시, 대문자가 있으면 구분", () => {
    const rows = parseDiff("@@ -1,1 +1,1 @@\n-Foo foo\n+한글 foo\n")
    expect(findMatches(rows, "foo")).toHaveLength(3)
    expect(findMatches(rows, "Foo")).toHaveLength(1)
    expect(findMatches(rows, "한글")).toEqual([{ rowId: rows[2]!.id, start: 0, end: 2 }])
  })

  it("mergeParts·markMatches 는 원문을 잃지 않고 경계를 합친다", () => {
    const parts = [
      { text: "const ", changed: false },
      { text: "x", changed: true },
    ]
    const merged = mergeParts(parts, [
      { text: "const", color: "#f00" },
      { text: " x", color: "#0f0" },
    ])
    expect(merged.map((p) => [p.text, p.changed, p.color])).toEqual([
      ["const", false, "#f00"],
      [" ", false, "#0f0"],
      ["x", true, "#0f0"],
    ])
    const marked = markMatches(merged, [{ start: 4, end: 7, current: true }])
    expect(marked.map((p) => p.text).join("")).toBe("const x")
    expect(marked.filter((p) => p.match).map((p) => p.text)).toEqual(["t", " ", "x"])
  })
})

describe("hunkPatch → git apply --cached", () => {
  let dir: string
  const git = async (args: string[], stdin?: string) => {
    const proc = Bun.spawn(["git", ...args], {
      cwd: dir,
      stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
      stdout: "pipe",
      stderr: "pipe",
    })
    const out = await new Response(proc.stdout).text()
    const err = await new Response(proc.stderr).text()
    if ((await proc.exited) !== 0) throw new Error(`git ${args.join(" ")}: ${err}`)
    return out
  }

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "soopgil-hunk-")))
    await git(["init", "-q", "-b", "main"])
    await git(["config", "user.email", "t@t"])
    await git(["config", "user.name", "t"])
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  async function hunksOf(content: string, changed: string) {
    await writeFile(join(dir, "f.txt"), content)
    await git(["add", "f.txt"])
    await git(["commit", "-qm", "init"])
    await writeFile(join(dir, "f.txt"), changed)
    const patch = await git(["diff", "--no-color", "f.txt"])
    const ids = parseDiff(patch)
      .filter((r): r is DiffRow & { hunk: string } => r.kind === "hunk" && r.hunk !== null)
      .map((r) => r.hunk)
    return { patch, ids }
  }

  it("두 hunk 중 첫 번째만 stage 하고 -R 로 되돌린다", async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const changed = [...lines]
    changed[1] = "FIRST"
    changed[18] = "SECOND"
    const { patch, ids } = await hunksOf(`${lines.join("\n")}\n`, `${changed.join("\n")}\n`)
    expect(ids).toHaveLength(2)
    const one = hunkPatch(patch, ids[0]!)
    await git(["apply", "--cached", "-"], one)
    const cached = await git(["diff", "--no-color", "--cached"])
    expect(cached).toContain("+FIRST")
    expect(cached).not.toContain("SECOND")
    await git(["apply", "--cached", "-R", "-"], one)
    expect(await git(["diff", "--cached"])).toBe("")
  })

  it("삭제만 있는 hunk 와 no-newline hunk 도 적용된다", async () => {
    const { patch, ids } = await hunksOf("a\nb\nc\n", "a\nc")
    const one = hunkPatch(patch, ids[0]!)
    await git(["apply", "--cached", "-"], one)
    expect(await git(["show", ":f.txt"])).toBe("a\nc")
  })
})

describe("review", () => {
  const rows = parseDiff(PATCH)
  const file = { path: "src/a.ts", group: "unstaged" as const }

  it("selectRange: 확장, 범위 안 재클릭은 해제, 코드 아닌 행은 무시", () => {
    const first = selectRange(null, rows, rows[1]!.id)
    const extended = selectRange(first, rows, rows[3]!.id)
    expect(extended).toEqual({ anchor: rows[1]!.id, focus: rows[3]!.id })
    expect(selectRange(extended, rows, rows[2]!.id)).toBeNull()
    expect(selectRange(extended, rows, rows[0]!.id)).toBe(extended)
  })

  it("makeComment: add 가 있으면 new 쪽 번호, 메시지 형식은 review.js 와 같다", () => {
    const comment = makeComment(file, rows, { anchor: rows[2]!.id, focus: rows[3]!.id }, "왜 3?")
    expect([comment.side, comment.fromLine, comment.toLine]).toEqual(["+", 2, 2])
    const whole = makeFileComment({ path: "b.md", oldPath: "a.md", group: "staged" }, "rename ok")
    expect(reviewMessage([comment, whole], "soopgil", "Working tree")).toBe(
      [
        "[review] 2 comment(s) on soopgil (Working tree)",
        "### src/a.ts:2-2\n\n```typescript\n-const b = 2\n+const b = 3\n```\n\n왜 3?",
        "### a.md → b.md (whole file, staged)\n\nrename ok",
      ].join("\n\n"),
    )
  })

  it("snippet 에 backtick 이 있으면 fence 를 늘리고, 40 줄을 넘으면 생략 안내로 끝낸다", () => {
    const body = Array.from({ length: 45 }, (_, i) => `+\`\`\` ${i}`).join("\n")
    const many = parseDiff(`@@ -0,0 +1,45 @@\n${body}\n`)
    const comment = makeComment(
      { path: "x.md", group: "commit" },
      many,
      { anchor: many[1]!.id, focus: many[45]!.id },
      "t",
    )
    const snippet = comment.snippet.split("\n")
    expect(snippet).toHaveLength(40)
    expect(snippet.at(-1)).toBe("… 6 more diff lines omitted")
    expect(reviewMessage([comment], "r", "s")).toContain("````markdown\n")
  })
})
