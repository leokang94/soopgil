import { describe, expect, it } from "bun:test"
import { parseDiff } from "../src/shared/diff.ts"
import {
  computeOffsets,
  indexAtScrollTop,
  revealScrollTop,
  scrollAnchorDelta,
  visibleRange,
  wrappedLineCount,
} from "../src/shared/difflayout.ts"
import {
  commentAnchorIndex,
  commentAnchorRowId,
  type ReviewComment,
  selectionLastRowId,
} from "../src/shared/review.ts"

// ── wrappedLineCount ─────────────────────────────────────────────────────────

describe("wrappedLineCount (줄 바꿈 높이 추정)", () => {
  it("폭에 맞으면 한 줄, 넘치면 칸 수만큼 줄이 는다", () => {
    expect(wrappedLineCount("abcd", 4)).toBe(1)
    expect(wrappedLineCount("abcde", 4)).toBe(2)
    expect(wrappedLineCount("a".repeat(9), 4)).toBe(3)
  })

  it("빈 줄도 한 줄을 차지한다", () => {
    expect(wrappedLineCount("", 40)).toBe(1)
  })

  it("한글은 두 칸으로 센다", () => {
    expect(wrappedLineCount("가나다", 4)).toBe(2)
  })

  it("탭은 다음 8칸 경계까지 간다", () => {
    expect(wrappedLineCount("\tx", 8)).toBe(2)
    expect(wrappedLineCount("ab\tc", 9)).toBe(1)
  })
})

// ── scrollAnchorDelta ────────────────────────────────────────────────────────

describe("scrollAnchorDelta (실측 보정)", () => {
  // 높이 20 인 행 10개, 지금 scrollTop 100 = 6번째 행(index 5)부터 보인다
  const offsets = computeOffsets(Array(10).fill(20))

  it("뷰포트 위로 지나간 행이 자라면 그만큼 내려 보던 내용을 제자리에 둔다", () => {
    expect(scrollAnchorDelta(offsets, [{ index: 1, from: 20, to: 60 }], 100)).toBe(40)
  })

  it("보이는 행이나 아래 행의 변화는 scrollTop 을 건드리지 않는다", () => {
    expect(scrollAnchorDelta(offsets, [{ index: 5, from: 20, to: 60 }], 100)).toBe(0)
    expect(scrollAnchorDelta(offsets, [{ index: 8, from: 20, to: 60 }], 100)).toBe(0)
  })

  it("위쪽 여러 행의 변화를 더하고, 줄어든 행은 빼 준다", () => {
    const changes = [
      { index: 0, from: 20, to: 40 },
      { index: 2, from: 20, to: 10 },
      { index: 7, from: 20, to: 80 },
    ]
    expect(scrollAnchorDelta(offsets, changes, 100)).toBe(10)
  })
})

// ── computeOffsets ───────────────────────────────────────────────────────────

describe("computeOffsets", () => {
  it("빈 배열 → [0]", () => {
    expect(Array.from(computeOffsets([]))).toEqual([0])
  })

  it("균등 높이 20px × 3", () => {
    expect(Array.from(computeOffsets([20, 20, 20]))).toEqual([0, 20, 40, 60])
  })

  it("가변 높이 블록 포함 — row row composer row", () => {
    // row(20) row(20) composer(80) row(20) → offsets
    expect(Array.from(computeOffsets([20, 20, 80, 20]))).toEqual([0, 20, 40, 120, 140])
  })

  it("단일 항목", () => {
    expect(Array.from(computeOffsets([100]))).toEqual([0, 100])
  })
})

// ── indexAtScrollTop ─────────────────────────────────────────────────────────

describe("indexAtScrollTop", () => {
  // 4 items each 20px: offsets = [0, 20, 40, 60, 80]
  const offsets = [0, 20, 40, 60, 80]

  it("scrollTop 0 → index 0", () => {
    expect(indexAtScrollTop(offsets, 0)).toBe(0)
  })

  it("scrollTop 20 → index 1 (두 번째 항목 경계)", () => {
    expect(indexAtScrollTop(offsets, 20)).toBe(1)
  })

  it("scrollTop 25 → index 1 (두 번째 항목 중간)", () => {
    expect(indexAtScrollTop(offsets, 25)).toBe(1)
  })

  it("scrollTop 59 → index 2", () => {
    expect(indexAtScrollTop(offsets, 59)).toBe(2)
  })

  it("scrollTop 79 → index 3", () => {
    expect(indexAtScrollTop(offsets, 79)).toBe(3)
  })

  it("가변 높이 블록 — offsets [0, 20, 40, 120, 140]", () => {
    const o = [0, 20, 40, 120, 140]
    expect(indexAtScrollTop(o, 41)).toBe(2) // composer 항목 안
    expect(indexAtScrollTop(o, 120)).toBe(3) // 네 번째 항목 경계
  })
})

// ── visibleRange ─────────────────────────────────────────────────────────────

describe("visibleRange", () => {
  // 5 items × 20px: offsets = [0, 20, 40, 60, 80, 100]
  const offsets = [0, 20, 40, 60, 80, 100]

  it("뷰포트 60px, overscan 0 → [0, 3)", () => {
    const [s, e] = visibleRange(offsets, 0, 60, 0)
    expect(s).toBe(0)
    expect(e).toBe(3)
  })

  it("overscan 20px 적용", () => {
    // scrollTop=60, viewportH=20, overscan=20: top=40, bottom=100 → items 2..4
    const [s, e] = visibleRange(offsets, 60, 20, 20)
    expect(s).toBe(2)
    expect(e).toBe(5)
  })

  it("가변 높이 블록 — offsets [0, 20, 40, 120, 140, 160]", () => {
    const o = [0, 20, 40, 120, 140, 160]
    // scrollTop=0, viewportH=60, overscan=0: items 0,1,2 (top=0,20,40 < 60)
    const [s, e] = visibleRange(o, 0, 60, 0)
    expect(s).toBe(0)
    expect(e).toBe(3)
  })

  it("scrollTop 하단 → 마지막 항목 포함", () => {
    const [s, e] = visibleRange(offsets, 80, 60, 0)
    expect(s).toBe(4)
    expect(e).toBe(5)
  })

  it("빈 배열 → [0, 0)", () => {
    const [s, e] = visibleRange([0], 0, 500, 0)
    expect(s).toBe(0)
    expect(e).toBe(0)
  })
})

// ── revealScrollTop ──────────────────────────────────────────────────────────

describe("revealScrollTop", () => {
  // 5 items × 20px
  const offsets = [0, 20, 40, 60, 80, 100]
  const heights = [20, 20, 20, 20, 20]
  const viewportH = 60

  it("이미 보이는 항목 → currentScrollTop 반환", () => {
    expect(revealScrollTop(offsets, heights, 1, viewportH, 0)).toBe(0)
  })

  it("아래 항목 (item 4) → 위로 스크롤", () => {
    // item 4: top=80, bottom=100; scrollTop=0, viewport=[0,60) → 보이지 않음
    const st = revealScrollTop(offsets, heights, 4, viewportH, 0)
    expect(st).toBeGreaterThan(0)
    // 결과: item 4 보여야 함 — st <= 80 and st+60 >= 100
    expect(st).toBeLessThanOrEqual(80)
    expect(st + viewportH).toBeGreaterThanOrEqual(100)
  })

  it("위 항목 (item 0) → 아래로 스크롤", () => {
    // scrollTop=80, viewport=[80,140) → item 0 (top=0) 보이지 않음
    const st = revealScrollTop(offsets, heights, 0, viewportH, 80)
    expect(st).toBeLessThan(80)
    expect(st).toBeGreaterThanOrEqual(0)
  })

  it("범위 밖 index → currentScrollTop 반환", () => {
    expect(revealScrollTop(offsets, heights, -1, viewportH, 40)).toBe(40)
    expect(revealScrollTop(offsets, heights, 10, viewportH, 40)).toBe(40)
  })
})

// ── remeasure 앵커 복원 수학 ──────────────────────────────────────────────────
// remeasure() 는 모든 행을 LINE_H 로 초기화하기 전에 (anchorIdx, anchorOffset) 를 저장하고,
// 초기화 뒤 offsets[anchorIdx] + anchorOffset 으로 스크롤 위치를 복원한다.
// 이 계산이 맞는지 순수 수학만으로 검증한다.
describe("remeasure 앵커 복원 (indexAtScrollTop + computeOffsets)", () => {
  const LINE_H = 20

  function anchorFor(heights: number[], scrollTop: number) {
    const offsets = computeOffsets(heights)
    const idx = indexAtScrollTop(offsets, scrollTop)
    const offset = scrollTop - (offsets[idx] ?? 0)
    return { idx, offset, offsets }
  }

  function restoreScrollTop(newHeights: number[], idx: number, offset: number) {
    const newOffsets = computeOffsets(newHeights)
    return (newOffsets[idx] ?? 0) + offset
  }

  it("모든 행 LINE_H 리셋 뒤 첫 번째 앵커 행을 복원한다", () => {
    // 원래 높이: 행 0=20, 행 1=60(줄 바꿈), 행 2=20
    const before = [20, 60, 20]
    // scrollTop=25: 행 1 안 5px
    const { idx, offset } = anchorFor(before, 25)
    expect(idx).toBe(1)
    expect(offset).toBe(5)
    // 리셋 후 모두 LINE_H
    const after = [LINE_H, LINE_H, LINE_H]
    const restored = restoreScrollTop(after, idx, offset)
    // 행 1 시작(20) + 5 = 25
    expect(restored).toBe(25)
  })

  it("하단에서 앵커를 저장하면 리셋 후 같은 행을 가리킨다", () => {
    // 5개 행, 위쪽에 줄 바꿈 행이 있어 scrollTop 이 크다
    const before = [20, 80, 20, 20, 20]
    // scrollTop=130: 행 3 안 (offsets=[0,20,100,120,140,160])
    const { idx, offset } = anchorFor(before, 130)
    expect(idx).toBe(3)
    expect(offset).toBe(10)
    const after = [LINE_H, LINE_H, LINE_H, LINE_H, LINE_H]
    const restored = restoreScrollTop(after, idx, offset)
    // 행 3 시작(60) + 10 = 70
    expect(restored).toBe(70)
  })

  it("scrollTop 0 → idx 0 offset 0 → 복원도 0", () => {
    const before = [20, 40, 20]
    const { idx, offset } = anchorFor(before, 0)
    expect(idx).toBe(0)
    expect(offset).toBe(0)
    const after = [LINE_H, LINE_H, LINE_H]
    expect(restoreScrollTop(after, idx, offset)).toBe(0)
  })

  it("행 내 오프셋이 새 LINE_H 를 초과해도 올바른 행을 가리킨다", () => {
    // 원래 행 1 높이 80px → offset 50px (행 안 깊이)
    // 리셋 후 LINE_H=20 → restoredTop = 20 + 50 = 70 (행 2 안)
    // 이건 기대 동작: 줄 바꿈이 풀리면 해당 행이 더 작아지므로 근사치로 복원
    const before = [20, 80, 20]
    const { idx, offset } = anchorFor(before, 70) // 행 1 안 50px
    expect(idx).toBe(1)
    expect(offset).toBe(50)
    const after = [LINE_H, LINE_H, LINE_H]
    const restored = restoreScrollTop(after, idx, offset)
    expect(restored).toBe(70) // 20(행1 시작) + 50(오프셋)
  })
})

// ── commentAnchorIndex (review.ts) ──────────────────────────────────────────

const PATCH = `diff --git a/file.ts b/file.ts
index 0000000..1111111 100644
--- a/file.ts
+++ b/file.ts
@@ -15,6 +15,8 @@ function f() {
 const a = 15
 const b = 16
-const c = 17
+const c_new = 17
+const d = 18
+const e = 19
 const x = 20
`

const rows = parseDiff(PATCH)

function makeComment(
  side: ReviewComment["side"],
  fromLine: number | null,
  toLine: number | null,
): ReviewComment {
  return {
    path: "file.ts",
    group: "commit",
    side,
    fromLine,
    toLine,
    snippet: "",
    text: "test comment",
    lang: null,
  }
}

describe("commentAnchorIndex (review.ts)", () => {
  it("file comment → -1 (상단)", () => {
    const c = makeComment("file", null, null)
    expect(commentAnchorIndex(c, rows)).toBe(-1)
  })

  it("+ side, toLine=19 → newLine 19 인 add 행", () => {
    const c = makeComment("+", 17, 19)
    const idx = commentAnchorIndex(c, rows)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(rows[idx]?.newLine).toBe(19)
  })

  it("- side, toLine=17 → oldLine 17 인 del 행", () => {
    const c = makeComment("-", 17, 17)
    const idx = commentAnchorIndex(c, rows)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(rows[idx]?.oldLine).toBe(17)
  })

  it("new side (context-only), toLine=20 → newLine 20 인 context 행", () => {
    const c = makeComment("new", 20, 20)
    const idx = commentAnchorIndex(c, rows)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(rows[idx]?.newLine).toBe(20)
  })
})

describe("commentAnchorRowId (review.ts)", () => {
  it("file comment → null", () => {
    expect(commentAnchorRowId(makeComment("file", null, null), rows)).toBeNull()
  })

  it("+ side toLine=19 → 행의 id 반환", () => {
    const id = commentAnchorRowId(makeComment("+", 17, 19), rows)
    expect(typeof id).toBe("string")
    expect(id).not.toBeNull()
    // 해당 행의 newLine 이 19 여야 한다
    const row = rows.find((r) => r.id === id)
    expect(row?.newLine).toBe(19)
  })

  it("- side toLine=17 → 행의 id 반환", () => {
    const id = commentAnchorRowId(makeComment("-", 17, 17), rows)
    const row = rows.find((r) => r.id === id)
    expect(row?.oldLine).toBe(17)
  })
})

describe("selectionLastRowId (composer 위치)", () => {
  it("위로 끌어 고른 범위도 화면에서 아래쪽 줄 밑에 composer 를 단다", () => {
    const code = rows.filter((r) => r.kind === "context" || r.kind === "add" || r.kind === "del")
    const top = code[1]!
    const bottom = code[4]!
    expect(selectionLastRowId({ anchor: bottom.id, focus: top.id }, rows)).toBe(bottom.id)
    expect(selectionLastRowId({ anchor: top.id, focus: bottom.id }, rows)).toBe(bottom.id)
  })
})
