import { describe, expect, test } from "bun:test"
import { type Action, act, parseAct } from "../src/client/input/actions.ts"

describe("actions: round-trip", () => {
  const cases: Action[] = [
    { type: "openCommit", rev: "abc123" },
    { type: "moveCursor", delta: 1 },
    { type: "moveCursor", delta: -1 },
    { type: "openFile", file: "src/foo.ts" },
    { type: "stepFile", delta: 1 },
    { type: "stepFile", delta: -1 },
    { type: "back" },
    { type: "lineAction", file: "src/bar.ts", line: 42, side: "new" },
    { type: "lineAction", file: "src/bar.ts", line: 1, side: "old" },
    { type: "stage", path: "src/baz.ts" },
    { type: "unstage", path: "src/baz.ts" },
    { type: "discard", path: "src/baz.ts" },
    { type: "copy", text: "hello world" },
    { type: "copy", text: "abc123", label: "abc" },
    { type: "openSheet", sheet: "files" },
    { type: "openSheet", sheet: "review" },
    { type: "openSheet", sheet: "branches" },
    { type: "openSheet", sheet: "settings" },
    { type: "openSelected" },
    { type: "stepHunk", delta: 1 },
    { type: "stepHunk", delta: -1 },
    { type: "openDiffSearch" },
    { type: "stepDiffMatch", delta: 1 },
    { type: "stepDiffMatch", delta: -1 },
    { type: "toggleDiffMode" },
    { type: "toggleExpand" },
    { type: "openEditorFile" },
    { type: "commentLine" },
    { type: "commentFile" },
    { type: "cycleAppearance" },
    { type: "focusToggle" },
    { type: "openSearch" },
    { type: "stepSearchMatch", delta: 1 },
    { type: "stepSearchMatch", delta: -1 },
    { type: "cursorFirst" },
    { type: "cursorLast" },
  ]

  for (const action of cases) {
    test(`${action.type}`, () => {
      const props = act(action)
      expect(typeof props["data-act"]).toBe("string")
      const parsed = parseAct(props["data-act"])
      expect(parsed).toEqual(action)
    })
  }
})

describe("actions: parseAct edge cases", () => {
  test("null input returns null", () => {
    expect(parseAct(null)).toBeNull()
  })

  test("undefined input returns null", () => {
    expect(parseAct(undefined)).toBeNull()
  })

  test("empty string returns null", () => {
    expect(parseAct("")).toBeNull()
  })

  test("invalid JSON returns null", () => {
    expect(parseAct("not-json")).toBeNull()
  })

  test("unknown type returns null", () => {
    expect(parseAct(JSON.stringify({ type: "unknownAction" }))).toBeNull()
  })

  test("missing type returns null", () => {
    expect(parseAct(JSON.stringify({ foo: "bar" }))).toBeNull()
  })

  test("file path with spaces round-trips", () => {
    const action: Action = { type: "openFile", file: "src/my file.ts" }
    expect(parseAct(act(action)["data-act"])).toEqual(action)
  })

  test("file path with # and & round-trips", () => {
    const action: Action = { type: "openFile", file: "src/a#b&c.ts" }
    expect(parseAct(act(action)["data-act"])).toEqual(action)
  })

  test("copy text with special chars round-trips", () => {
    const action: Action = { type: "copy", text: 'hello "world" & <more>' }
    expect(parseAct(act(action)["data-act"])).toEqual(action)
  })
})
