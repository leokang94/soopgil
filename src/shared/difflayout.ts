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
