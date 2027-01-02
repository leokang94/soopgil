// diff 레이아웃 수학: 가변 높이 가상화의 offset 계산, 이진 탐색, reveal.
// DOM 없이 순수하게 — test/difflayout.test.ts 에서 검증한다.

/** 각 항목 높이 배열에서 누적 offset 배열을 계산한다. offsets[i] = items[0..i-1] 의 합. */
export function computeOffsets(heights: readonly number[]): readonly number[] {
  const result = new Array<number>(heights.length + 1)
  result[0] = 0
  for (let i = 0; i < heights.length; i++) {
    result[i + 1] = result[i]! + heights[i]!
  }
  return result
}

/**
 * offsets 에서 scrollTop 에 걸린 첫 번째 항목 index 를 이진 탐색으로 찾는다.
 * offsets.length === heights.length + 1 이어야 한다.
 */
export function indexAtScrollTop(offsets: readonly number[], scrollTop: number): number {
  const count = offsets.length - 1
  if (count <= 0) return 0
  let lo = 0
  let hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (offsets[mid]! <= scrollTop) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * 보이는 항목 범위 [start, end) — overscanPx 위아래 추가 렌더 포함.
 */
export function visibleRange(
  offsets: readonly number[],
  scrollTop: number,
  viewportH: number,
  overscanPx: number,
): [number, number] {
  const count = offsets.length - 1
  if (count === 0) return [0, 0]
  const top = Math.max(0, scrollTop - overscanPx)
  const bottom = scrollTop + viewportH + overscanPx
  const start = indexAtScrollTop(offsets, top)
  let end = start + 1
  while (end < count && offsets[end]! < bottom) end++
  return [start, Math.min(count, end)]
}

/**
 * itemIndex 가 뷰포트에 오도록 필요한 scrollTop.
 * 이미 보이면 currentScrollTop 을 그대로 반환한다.
 */
export function revealScrollTop(
  offsets: readonly number[],
  heights: readonly number[],
  itemIndex: number,
  viewportH: number,
  currentScrollTop: number,
): number {
  if (itemIndex < 0 || itemIndex >= heights.length) return currentScrollTop
  const top = offsets[itemIndex]!
  const bottom = top + heights[itemIndex]!
  if (top >= currentScrollTop && bottom <= currentScrollTop + viewportH) return currentScrollTop
  if (top < currentScrollTop) return Math.max(0, top - Math.floor(viewportH / 3))
  return Math.max(0, bottom - Math.floor((viewportH * 2) / 3))
}

/** CSS 기본 tab-size 와 같다 — pre-wrap 에서 탭은 다음 8칸 경계까지 간다 */
const TAB_COLS = 8

// 한글·한자·가나·전각은 고정폭 글꼴에서도 두 칸 가까이 차지한다
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  )
}

/**
 * 줄 바꿈을 켰을 때 text 가 cols 칸 폭에서 몇 줄이 되는지 추정한다.
 * 아직 그려지지 않은 행의 높이를 정하는 데만 쓴다 — 그려진 행은 실측값이 덮어쓴다.
 */
export function wrappedLineCount(text: string, cols: number): number {
  if (cols <= 0) return 1
  let width = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === "\t") width += TAB_COLS - (width % TAB_COLS)
    else width += isWide(code) ? 2 : 1
  }
  return Math.max(1, Math.ceil(width / cols))
}

export interface HeightChange {
  readonly index: number
  readonly from: number
  readonly to: number
}

/**
 * 추정 높이가 실측으로 바뀔 때 scrollTop 을 얼마나 옮겨야 보던 내용이 그 자리에 남는지.
 * 뷰포트 위로 완전히 지나간 행의 변화만 더한다 — 보이는 행이 자라는 것은 사용자가 보는 그대로 둔다.
 * 행이 absolute 로 놓여 브라우저의 scroll anchoring 이 닿지 않아 직접 보정한다.
 */
export function scrollAnchorDelta(
  offsets: readonly number[],
  changes: readonly HeightChange[],
  scrollTop: number,
): number {
  let delta = 0
  for (const c of changes) {
    if (offsets[c.index]! + c.from <= scrollTop) delta += c.to - c.from
  }
  return delta
}
