// gg의 picker_test.go를 TypeScript로 포팅
import { describe, expect, it } from "bun:test"
import type { BranchEntry, PickerState } from "../src/shared/picker.ts"
import {
  buildPickerItems,
  filteredItems,
  focusToggle,
  fuzzyMatch,
  isPickedAll,
  isPickedFocus,
  openPicker,
  togglePick,
} from "../src/shared/picker.ts"

function makeState(
  items: BranchEntry[],
  selected: string[],
  pickOrder: string[],
  query: string,
): PickerState {
  return {
    visible: true,
    items,
    query,
    cursor: 0,
    selected: new Set(selected),
    pickOrder,
    mainBranch: "main",
    currentBranch: "main",
  }
}

// ── fuzzyMatch 테스트 ─────────────────────────────────────────────────────────

describe("fuzzyMatch", () => {
  it("빈 쿼리는 모든 것에 매치", () => {
    expect(fuzzyMatch("", "anything")).toBe(true)
  })

  it("정확 일치", () => {
    expect(fuzzyMatch("main", "main")).toBe(true)
  })

  it("부분 수열 / 대소문자 무시", () => {
    const cases: [string, string, boolean][] = [
      ["mn", "main", true], // subsequence
      ["mn", "moon", true], // m..n
      ["MN", "main", true], // 대소문자 무시
      ["MaIn", "main", true],
      ["xyz", "main", false],
      ["origin/", "origin/main", true],
      ["om", "origin/main", true],
      ["oi", "origin/main", true],
      ["ab", "a", false],
    ]
    for (const [query, name, want] of cases) {
      expect(fuzzyMatch(query, name)).toBe(want)
    }
  })
})

// ── filteredItems 순서 테스트 ─────────────────────────────────────────────────

describe("filteredItems", () => {
  it("로컬 → 리모트 순서 유지", () => {
    const p = makeState(
      [
        { name: "dev", displayName: "dev", isLocal: true },
        { name: "main", displayName: "main", isLocal: true },
        { name: "origin/dev", displayName: "origin/dev", isLocal: false },
        { name: "origin/main", displayName: "origin/main", isLocal: false },
      ],
      [],
      [],
      "",
    )
    const items = filteredItems(p)
    expect(items).toHaveLength(4)
    expect(items[0]?.name).toBe("dev")
    expect(items[1]?.name).toBe("main")
    expect(items[2]?.name).toBe("origin/dev")
    expect(items[3]?.name).toBe("origin/main")
  })

  it("선택된 항목이 맨 위에 위치", () => {
    const p = makeState(
      [
        { name: "dev", displayName: "dev", isLocal: true },
        { name: "main", displayName: "main", isLocal: true },
        { name: "origin/dev", displayName: "origin/dev", isLocal: false },
        { name: "origin/main", displayName: "origin/main", isLocal: false },
      ],
      ["origin/dev"],
      ["origin/dev"],
      "",
    )
    const items = filteredItems(p)
    expect(items[0]?.name).toBe("origin/dev")
    expect(items[1]?.name).toBe("dev")
    expect(items[2]?.name).toBe("main")
    expect(items[3]?.name).toBe("origin/main")
  })

  it("선택된 항목은 필터와 무관하게 항상 표시됨", () => {
    const p = makeState(
      [
        { name: "main", displayName: "main", isLocal: true },
        { name: "dev", displayName: "dev", isLocal: true },
      ],
      ["dev"],
      ["dev"],
      "main",
    )
    const items = filteredItems(p)
    // dev는 필터 "main"과 일치하지 않지만 선택됐으므로 맨 위
    expect(items[0]?.name).toBe("dev")
    expect(items[1]?.name).toBe("main")
  })

  it("fuzzy 필터 적용", () => {
    const p = makeState(
      [
        { name: "main", displayName: "main", isLocal: true },
        { name: "feature/my-branch", displayName: "feature/my-branch", isLocal: true },
        { name: "origin/main", displayName: "origin/main", isLocal: false },
      ],
      [],
      [],
      "ain",
    )
    const items = filteredItems(p)
    const names = items.map((i) => i.name)
    expect(names).not.toContain("feature/my-branch") // 'a' 뒤에 'i'가 없음
    expect(names).toContain("main")
  })

  it("여러 picks의 순서 보존", () => {
    const p = makeState(
      [
        { name: "aaa", displayName: "aaa", isLocal: true },
        { name: "bbb", displayName: "bbb", isLocal: true },
        { name: "ccc", displayName: "ccc", isLocal: true },
      ],
      ["ccc", "aaa"],
      ["ccc", "aaa"],
      "",
    )
    const items = filteredItems(p)
    expect(items[0]?.name).toBe("ccc")
    expect(items[1]?.name).toBe("aaa")
    expect(items[2]?.name).toBe("bbb")
  })
})

// ── togglePick 테스트 ─────────────────────────────────────────────────────────

describe("togglePick", () => {
  it("추가 후 제거", () => {
    let p = makeState([], [], [], "")
    p = togglePick(p, "main")
    expect(p.selected.has("main")).toBe(true)
    expect(p.pickOrder).toEqual(["main"])

    p = togglePick(p, "main")
    expect(p.selected.has("main")).toBe(false)
    expect(p.pickOrder).toHaveLength(0)
  })
})

// ── isPickedAll / isPickedFocus ───────────────────────────────────────────────

describe("isPickedAll / isPickedFocus", () => {
  it("@all 상태 감지", () => {
    expect(isPickedAll({ pickOrder: ["@all"] })).toBe(true)
    expect(isPickedAll({ pickOrder: [] })).toBe(false)
    expect(isPickedAll({ pickOrder: ["main"] })).toBe(false)
  })

  it("Focus 상태 감지", () => {
    expect(isPickedFocus({ pickOrder: [] })).toBe(true)
    expect(isPickedFocus({ pickOrder: ["@main", "@current"] })).toBe(true)
    expect(isPickedFocus({ pickOrder: ["@current", "@main"] })).toBe(true)
    expect(isPickedFocus({ pickOrder: ["main"] })).toBe(false)
    expect(isPickedFocus({ pickOrder: ["@all"] })).toBe(false)
  })
})

// ── buildPickerItems 테스트 ───────────────────────────────────────────────────

describe("buildPickerItems", () => {
  it("로컬 → 리모트 순서, HEAD 제외", () => {
    const items = buildPickerItems(["main", "dev"], ["origin/HEAD", "origin/main", "origin/dev"])
    expect(items.map((i) => i.name)).toEqual(["dev", "main", "origin/main", "origin/dev"])
    expect(items[0]?.isLocal).toBe(true)
    expect(items[2]?.isLocal).toBe(false)
  })
})

// ── openPicker 초기화 테스트 ──────────────────────────────────────────────────

describe("openPicker", () => {
  const base = {
    visible: false,
    items: [],
    query: "",
    cursor: 0,
    selected: new Set<string>(),
    pickOrder: [],
    mainBranch: "main",
    currentBranch: "feat",
  } satisfies PickerState

  const items: BranchEntry[] = [
    { name: "main", displayName: "main", isLocal: true },
    { name: "dev", displayName: "dev", isLocal: true },
  ]

  it("특정 브랜치 선택: PickOrder에 그대로 복사", () => {
    const opened = openPicker(base, items, ["main", "dev"])
    expect(opened.visible).toBe(true)
    expect(opened.pickOrder).toEqual(["main", "dev"])
    expect(opened.selected.has("main")).toBe(true)
    expect(opened.selected.has("dev")).toBe(true)
    expect(opened.query).toBe("")
  })

  it("Focus 선택 [@main,@current]: PickOrder 비움 (Focus 퀵 로우로 표시)", () => {
    // gg app.go:652: else if !selection.IsFocus → Focus이면 PickOrder=nil
    const opened = openPicker(base, items, ["@main", "@current"])
    expect(opened.pickOrder).toHaveLength(0)
    expect(opened.selected.size).toBe(0)
    // isPickedFocus가 true를 반환하므로 Focus 퀵 로우가 체크됨
    expect(isPickedFocus(opened)).toBe(true)
    // @main/@current가 pinned 아이템으로 보이지 않아야 함
    expect(filteredItems(opened).some((i) => i.name === "@main")).toBe(false)
  })

  it("빈 선택(null): Focus로 취급 — PickOrder 비움", () => {
    const opened = openPicker(base, items, null)
    expect(opened.pickOrder).toHaveLength(0)
    expect(isPickedFocus(opened)).toBe(true)
  })

  it("@all 선택: PickOrder=[@all]", () => {
    const opened = openPicker(base, items, ["@all"])
    expect(opened.pickOrder).toEqual(["@all"])
    expect(opened.selected.has("@all")).toBe(true)
    expect(isPickedAll(opened)).toBe(true)
  })
})

describe("focusToggle", () => {
  it("비-Focus 선택은 previous 에 보관하고 Focus 로 전환한다", () => {
    expect(focusToggle(["feat/a", "main"], [])).toEqual({
      branches: ["@main", "@current"],
      previous: ["feat/a", "main"],
    })
  })

  it("Focus 에서는 previous 로 복귀하고 previous 를 비운다 (gg 와 같은 파일 결과)", () => {
    expect(focusToggle(["@main", "@current"], ["feat/a"])).toEqual({
      branches: ["feat/a"],
      previous: [],
    })
    // 선택 파일이 없을 때(빈 배열)도 Focus 다
    expect(focusToggle([], ["@all"])).toEqual({ branches: ["@all"], previous: [] })
  })

  it("Focus 인데 previous 가 없으면 아무것도 바꾸지 않는다", () => {
    expect(focusToggle(["@current", "@main"], [])).toBeNull()
  })
})
