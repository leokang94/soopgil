import { expect, test } from "bun:test"
import { navToSearch, parseNav, withoutThemeOverride } from "../src/client/nav-state.ts"

// ── parseNav ──────────────────────────────────────────────────────────────────

test("parseNav: 빈 문자열 → graph", () => {
  expect(parseNav("")).toEqual({ kind: "graph" })
})

test("parseNav: sel 없음 → graph", () => {
  expect(parseNav("root=%2Frepo&t=tok")).toEqual({ kind: "graph" })
})

test("parseNav: sel 만 있음 → detail", () => {
  expect(parseNav("?sel=abc1234")).toEqual({ kind: "detail", sel: "abc1234" })
})

test("parseNav: sel + pane=diff, file 없음 → diff (file null, group null)", () => {
  expect(parseNav("?sel=abc1234&pane=diff")).toEqual({
    kind: "diff",
    sel: "abc1234",
    file: null,
    group: null,
  })
})

test("parseNav: sel + pane=diff + file → diff with file, group null", () => {
  expect(parseNav("?sel=abc1234&pane=diff&file=src%2Ffoo.ts")).toEqual({
    kind: "diff",
    sel: "abc1234",
    file: "src/foo.ts",
    group: null,
  })
})

test("parseNav: sel + pane=diff + file + group → diff with file and group", () => {
  expect(parseNav("?sel=abc1234&pane=diff&file=src%2Ffoo.ts&group=staged")).toEqual({
    kind: "diff",
    sel: "abc1234",
    file: "src/foo.ts",
    group: "staged",
  })
})

// CLI 고정 대상 URL — view 파라미터가 있어도 sel 이 없으면 graph
test("parseNav: CLI view=show → graph (sel 없음)", () => {
  expect(parseNav("?view=show&rev=HEAD&root=%2Frepo&t=tok")).toEqual({ kind: "graph" })
})

test("parseNav: CLI view=diff → graph", () => {
  expect(parseNav("?view=diff&range=HEAD~3..HEAD&root=%2Frepo&t=tok")).toEqual({ kind: "graph" })
})

test("parseNav: CLI view=status → graph", () => {
  expect(parseNav("?view=status&root=%2Frepo&t=tok")).toEqual({ kind: "graph" })
})

// ── navToSearch 왕복 ───────────────────────────────────────────────────────────

test("navToSearch 왕복: graph — root·t·target 보존, sel 없음", () => {
  const search = "root=%2Frepo&t=tok&target=herdr"
  const result = navToSearch(search, { kind: "graph" })
  const p = new URLSearchParams(result)
  expect(p.get("root")).toBe("/repo")
  expect(p.get("t")).toBe("tok")
  expect(p.get("target")).toBe("herdr")
  expect(p.get("sel")).toBeNull()
  expect(p.get("pane")).toBeNull()
})

test("navToSearch 왕복: detail — sel 추가, pane 없음", () => {
  const search = "root=%2Frepo&t=tok&target=herdr"
  const result = navToSearch(search, { kind: "detail", sel: "deadbeef" })
  const p = new URLSearchParams(result)
  expect(p.get("root")).toBe("/repo")
  expect(p.get("t")).toBe("tok")
  expect(p.get("sel")).toBe("deadbeef")
  expect(p.get("pane")).toBeNull()
  // 왕복
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "detail", sel: "deadbeef" })
})

test("navToSearch 왕복: diff with file, group null", () => {
  const search = "root=%2Frepo&t=tok"
  const result = navToSearch(search, {
    kind: "diff",
    sel: "cafebabe",
    file: "src/app.ts",
    group: null,
  })
  const p = new URLSearchParams(result)
  expect(p.get("sel")).toBe("cafebabe")
  expect(p.get("pane")).toBe("diff")
  expect(p.get("file")).toBe("src/app.ts")
  expect(p.get("group")).toBeNull()
  expect(p.get("root")).toBe("/repo")
  expect(p.get("t")).toBe("tok")
  // 왕복
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "cafebabe", file: "src/app.ts", group: null })
})

test("navToSearch 왕복: diff with file and group", () => {
  const search = "root=%2Frepo&t=tok"
  const result = navToSearch(search, {
    kind: "diff",
    sel: "cafebabe",
    file: "src/app.ts",
    group: "staged",
  })
  const p = new URLSearchParams(result)
  expect(p.get("sel")).toBe("cafebabe")
  expect(p.get("pane")).toBe("diff")
  expect(p.get("file")).toBe("src/app.ts")
  expect(p.get("group")).toBe("staged")
  // 왕복
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "cafebabe", file: "src/app.ts", group: "staged" })
})

test("navToSearch 왕복: diff file null, group null", () => {
  const search = "root=%2Frepo&t=tok"
  const result = navToSearch(search, { kind: "diff", sel: "abc", file: null, group: null })
  const p = new URLSearchParams(result)
  expect(p.get("file")).toBeNull()
  expect(p.get("group")).toBeNull()
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "abc", file: null, group: null })
})

// 구 URL 하위 호환 — file 만 있고 group 없으면 group: null 로 파싱된다
test("parseNav: 구 URL(file만, group 없음)은 group null 로 파싱", () => {
  const nav = parseNav("?sel=abc&pane=diff&file=src%2Ffoo.ts")
  expect(nav).toEqual({ kind: "diff", sel: "abc", file: "src/foo.ts", group: null })
})

// 특수 문자 인코딩 — 공백·#·& 가 든 파일 경로
test("navToSearch: 파일 경로에 공백·#·& 가 있어도 왕복 보장", () => {
  const search = "root=%2Frepo&t=tok"
  const file = "src/my file #1 & more.ts"
  const result = navToSearch(search, { kind: "diff", sel: "abc", file, group: "unstaged" })
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "abc", file, group: "unstaged" })
})

// 모르는 파라미터 보존
test("navToSearch: 모르는 파라미터를 그대로 보존한다", () => {
  const search = "root=%2Frepo&t=tok&unknown=xyz&sel=old&pane=diff&file=old.ts&group=staged"
  const result = navToSearch(search, { kind: "detail", sel: "new" })
  const p = new URLSearchParams(result)
  expect(p.get("unknown")).toBe("xyz")
  expect(p.get("sel")).toBe("new")
  expect(p.get("pane")).toBeNull()
  expect(p.get("file")).toBeNull()
  expect(p.get("group")).toBeNull()
})

// uncommitted 해시 왕복
test("navToSearch 왕복: uncommitted", () => {
  const result = navToSearch("root=%2Frepo&t=tok", { kind: "detail", sel: "uncommitted" })
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "detail", sel: "uncommitted" })
})

// 사용자가 직접 바꾼 테마 값의 ADE override 만 지운다 — nav·토큰과 바꾸지 않은 override 는 그대로 둬야 reload 가 같은 page 로 온다
test("withoutThemeOverride: 지정한 override 만 지우고 나머지는 남긴다", () => {
  const search = "?root=%2Frepo&t=tok&sel=abc&appearance=dark&theme=dracula"
  expect(withoutThemeOverride(search, ["theme", "appearance"])).toBe("?root=%2Frepo&t=tok&sel=abc")
  // t 키는 appearance 만 바꾼다 — palette override 는 남긴다
  expect(withoutThemeOverride(search, ["appearance"])).toBe(
    "?root=%2Frepo&t=tok&sel=abc&theme=dracula",
  )
  expect(withoutThemeOverride("?appearance=dark", ["appearance"])).toBe("")
  expect(withoutThemeOverride("?root=%2Frepo&t=tok", ["theme", "appearance"])).toBeNull()
})
