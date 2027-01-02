// keymap 파리티 테스트 — main 브랜치의 동작을 스코프별로 고정한다.
// 키 추가·변경 시 이 파일도 함께 수정한다.
import { describe, expect, test } from "bun:test"
import { KEYMAP, type KeyScope, lookupKey } from "../src/client/input/keymap.ts"

describe("keymap: lookupKey — graph 스코프 (main 동작 파리티)", () => {
  test("j → moveCursor delta 1", () => {
    expect(lookupKey("graph", "j")).toEqual({ type: "moveCursor", delta: 1 })
  })
  test("k → moveCursor delta -1", () => {
    expect(lookupKey("graph", "k")).toEqual({ type: "moveCursor", delta: -1 })
  })
  test("ArrowDown → moveCursor delta 1", () => {
    expect(lookupKey("graph", "ArrowDown")).toEqual({ type: "moveCursor", delta: 1 })
  })
  test("ArrowUp → moveCursor delta -1", () => {
    expect(lookupKey("graph", "ArrowUp")).toEqual({ type: "moveCursor", delta: -1 })
  })
  test("Enter → openSelected", () => {
    expect(lookupKey("graph", "Enter")).toEqual({ type: "openSelected" })
  })
  test("Escape → back", () => {
    expect(lookupKey("graph", "Escape")).toEqual({ type: "back" })
  })
  test("b → openSheet branches", () => {
    expect(lookupKey("graph", "b")).toEqual({ type: "openSheet", sheet: "branches" })
  })
  test(", → openSheet settings", () => {
    expect(lookupKey("graph", ",")).toEqual({ type: "openSheet", sheet: "settings" })
  })
  test("t → cycleAppearance", () => {
    expect(lookupKey("graph", "t")).toEqual({ type: "cycleAppearance" })
  })
  test("f → focusToggle", () => {
    expect(lookupKey("graph", "f")).toEqual({ type: "focusToggle" })
  })
  test("/ → openSearch", () => {
    expect(lookupKey("graph", "/")).toEqual({ type: "openSearch" })
  })
  test("n → stepSearchMatch delta 1", () => {
    expect(lookupKey("graph", "n")).toEqual({ type: "stepSearchMatch", delta: 1 })
  })
  test("N → stepSearchMatch delta -1", () => {
    expect(lookupKey("graph", "N")).toEqual({ type: "stepSearchMatch", delta: -1 })
  })
  test("g → cursorFirst", () => {
    expect(lookupKey("graph", "g")).toEqual({ type: "cursorFirst" })
  })
  test("G → cursorLast", () => {
    expect(lookupKey("graph", "G")).toEqual({ type: "cursorLast" })
  })
})

describe("keymap: lookupKey — detail 스코프 (main 동작 파리티)", () => {
  test("j → moveCursor delta 1 (파일 목록 커서; graph 와 동일 Action)", () => {
    expect(lookupKey("detail", "j")).toEqual({ type: "moveCursor", delta: 1 })
  })
  test("k → moveCursor delta -1", () => {
    expect(lookupKey("detail", "k")).toEqual({ type: "moveCursor", delta: -1 })
  })
  test("Enter → openSelected (파일 열기; 핸들러가 대상 결정)", () => {
    expect(lookupKey("detail", "Enter")).toEqual({ type: "openSelected" })
  })
  test("Escape → back", () => {
    expect(lookupKey("detail", "Escape")).toEqual({ type: "back" })
  })
  test("b → openSheet branches", () => {
    expect(lookupKey("detail", "b")).toEqual({ type: "openSheet", sheet: "branches" })
  })
  test(", → openSheet settings", () => {
    expect(lookupKey("detail", ",")).toEqual({ type: "openSheet", sheet: "settings" })
  })
  test("t → cycleAppearance", () => {
    expect(lookupKey("detail", "t")).toEqual({ type: "cycleAppearance" })
  })
  test("f → focusToggle", () => {
    expect(lookupKey("detail", "f")).toEqual({ type: "focusToggle" })
  })
})

describe("keymap: lookupKey — diff 스코프 (main changes-view onKeyDown 파리티)", () => {
  test("j → stepFile delta 1", () => {
    expect(lookupKey("diff", "j")).toEqual({ type: "stepFile", delta: 1 })
  })
  test("k → stepFile delta -1", () => {
    expect(lookupKey("diff", "k")).toEqual({ type: "stepFile", delta: -1 })
  })
  test("ArrowDown → stepFile delta 1", () => {
    expect(lookupKey("diff", "ArrowDown")).toEqual({ type: "stepFile", delta: 1 })
  })
  test("ArrowUp → stepFile delta -1", () => {
    expect(lookupKey("diff", "ArrowUp")).toEqual({ type: "stepFile", delta: -1 })
  })
  test("] → stepHunk delta 1 (main: ] [ hunk)", () => {
    expect(lookupKey("diff", "]")).toEqual({ type: "stepHunk", delta: 1 })
  })
  test("[ → stepHunk delta -1", () => {
    expect(lookupKey("diff", "[")).toEqual({ type: "stepHunk", delta: -1 })
  })
  test("/ → openDiffSearch", () => {
    expect(lookupKey("diff", "/")).toEqual({ type: "openDiffSearch" })
  })
  test("n → stepDiffMatch delta 1", () => {
    expect(lookupKey("diff", "n")).toEqual({ type: "stepDiffMatch", delta: 1 })
  })
  test("N → stepDiffMatch delta -1", () => {
    expect(lookupKey("diff", "N")).toEqual({ type: "stepDiffMatch", delta: -1 })
  })
  test("u → toggleDiffMode", () => {
    expect(lookupKey("diff", "u")).toEqual({ type: "toggleDiffMode" })
  })
  test("w → toggleWrap (graph 에서는 바인딩 없음)", () => {
    expect(lookupKey("diff", "w")).toEqual({ type: "toggleWrap" })
    expect(lookupKey("graph", "w")).toBeNull()
  })
  test("z → toggleExpand", () => {
    expect(lookupKey("diff", "z")).toEqual({ type: "toggleExpand" })
  })
  test("o → openEditorFile", () => {
    expect(lookupKey("diff", "o")).toEqual({ type: "openEditorFile" })
  })
  test("c → commentLine", () => {
    expect(lookupKey("diff", "c")).toEqual({ type: "commentLine" })
  })
  test("C → commentFile", () => {
    expect(lookupKey("diff", "C")).toEqual({ type: "commentFile" })
  })
  test("Escape → back", () => {
    expect(lookupKey("diff", "Escape")).toEqual({ type: "back" })
  })
  test(", → openSheet settings", () => {
    expect(lookupKey("diff", ",")).toEqual({ type: "openSheet", sheet: "settings" })
  })
  test("t → cycleAppearance", () => {
    expect(lookupKey("diff", "t")).toEqual({ type: "cycleAppearance" })
  })
  test("b 는 diff 스코프에 없다 (main 에서도 없었음)", () => {
    expect(lookupKey("diff", "b")).toBeNull()
  })
  test("f 는 diff 스코프에 없다 (main 에서도 없었음)", () => {
    expect(lookupKey("diff", "f")).toBeNull()
  })
})

describe("keymap: lookupKey — picker 스코프", () => {
  test("Escape → back", () => {
    expect(lookupKey("picker", "Escape")).toEqual({ type: "back" })
  })
  test("j 는 picker 스코프에 없다", () => {
    expect(lookupKey("picker", "j")).toBeNull()
  })
})

describe("keymap: 스코프 간 차이", () => {
  test("같은 j 가 스코프마다 다른 Action 을 반환한다", () => {
    expect(lookupKey("graph", "j")?.type).toBe("moveCursor")
    expect(lookupKey("diff", "j")?.type).toBe("stepFile")
  })
  test("같은 / 가 graph 에서는 openSearch, diff 에서는 openDiffSearch", () => {
    expect(lookupKey("graph", "/")).toEqual({ type: "openSearch" })
    expect(lookupKey("diff", "/")).toEqual({ type: "openDiffSearch" })
  })
  test("같은 n 이 graph 에서는 stepSearchMatch, diff 에서는 stepDiffMatch", () => {
    expect(lookupKey("graph", "n")?.type).toBe("stepSearchMatch")
    expect(lookupKey("diff", "n")?.type).toBe("stepDiffMatch")
  })
  test("알 수 없는 키 → null", () => {
    expect(lookupKey("graph", "F12")).toBeNull()
  })
})

describe("keymap: Ctrl 수정자", () => {
  test("Ctrl+Y 는 확정한 검색의 매치를 복사한다", () => {
    expect(lookupKey("graph", "y", { shift: false, ctrl: true })).toEqual({
      type: "copySearchMatch",
    })
    expect(lookupKey("detail", "y", { shift: false, ctrl: true })).toEqual({
      type: "copySearchMatch",
    })
  })
  test("Ctrl 없는 y 는 바인딩이 없다", () => {
    expect(lookupKey("graph", "y")).toBeNull()
  })
  test("Ctrl 과 함께 누른 j 는 j 로 치지 않는다 — 브라우저 단축키를 가로채지 않는다", () => {
    expect(lookupKey("graph", "j", { shift: false, ctrl: true })).toBeNull()
  })
})

describe("keymap: 테이블 일관성", () => {
  test("모든 바인딩의 scope 는 유효한 KeyScope 값이다", () => {
    const validScopes: readonly KeyScope[] = ["graph", "detail", "diff", "picker"]
    for (const b of KEYMAP) {
      expect(validScopes).toContain(b.scope)
    }
  })

  test("모든 바인딩의 action.type 은 비어있지 않다", () => {
    for (const b of KEYMAP) {
      expect(b.action.type.length).toBeGreaterThan(0)
    }
  })

  test("detail 스코프의 j 는 graph 와 동일하게 moveCursor 다", () => {
    expect(lookupKey("detail", "j")).toEqual(lookupKey("graph", "j"))
  })
})
