import { expect, test } from "bun:test"
import { navToSearch, parseNav } from "../src/client/nav-state.ts"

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

test("parseNav: sel + pane=diff, file 없음 → diff (file null)", () => {
  expect(parseNav("?sel=abc1234&pane=diff")).toEqual({ kind: "diff", sel: "abc1234", file: null })
})

test("parseNav: sel + pane=diff + file → diff with file", () => {
  expect(parseNav("?sel=abc1234&pane=diff&file=src%2Ffoo.ts")).toEqual({
    kind: "diff",
    sel: "abc1234",
    file: "src/foo.ts",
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

test("navToSearch 왕복: diff with file", () => {
  const search = "root=%2Frepo&t=tok"
  const result = navToSearch(search, { kind: "diff", sel: "cafebabe", file: "src/app.ts" })
  const p = new URLSearchParams(result)
  expect(p.get("sel")).toBe("cafebabe")
  expect(p.get("pane")).toBe("diff")
  expect(p.get("file")).toBe("src/app.ts")
  expect(p.get("root")).toBe("/repo")
  expect(p.get("t")).toBe("tok")
  // 왕복
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "cafebabe", file: "src/app.ts" })
})

test("navToSearch 왕복: diff file null", () => {
  const search = "root=%2Frepo&t=tok"
  const result = navToSearch(search, { kind: "diff", sel: "abc", file: null })
  const p = new URLSearchParams(result)
  expect(p.get("file")).toBeNull()
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "abc", file: null })
})

// 특수 문자 인코딩 — 공백·#·& 가 든 파일 경로
test("navToSearch: 파일 경로에 공백·#·& 가 있어도 왕복 보장", () => {
  const search = "root=%2Frepo&t=tok"
  const file = "src/my file #1 & more.ts"
  const result = navToSearch(search, { kind: "diff", sel: "abc", file })
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "diff", sel: "abc", file })
})

// 모르는 파라미터 보존
test("navToSearch: 모르는 파라미터를 그대로 보존한다", () => {
  const search = "root=%2Frepo&t=tok&unknown=xyz&sel=old&pane=diff&file=old.ts"
  const result = navToSearch(search, { kind: "detail", sel: "new" })
  const p = new URLSearchParams(result)
  expect(p.get("unknown")).toBe("xyz")
  expect(p.get("sel")).toBe("new")
  expect(p.get("pane")).toBeNull()
  expect(p.get("file")).toBeNull()
})

// uncommitted 해시 왕복
test("navToSearch 왕복: uncommitted", () => {
  const result = navToSearch("root=%2Frepo&t=tok", { kind: "detail", sel: "uncommitted" })
  const nav = parseNav(`?${result}`)
  expect(nav).toEqual({ kind: "detail", sel: "uncommitted" })
})
