// 그래프 레인 색상 — CSS 커스텀 프로퍼티로 반환해 테마 전환을 CSS 가 담당하게 한다
// SVG presentation attribute 는 var() 를 해석 못하므로 호출부에서 style={{ stroke/fill }} 로 쓸 것

/** colorIndex → CSS 커스텀 프로퍼티 문자열; -1이거나 범위 초과 시 var(--faint) 반환 */
export function laneColor(colorIndex: number): string {
  if (colorIndex < 0) return "var(--faint)"
  return `var(--lane-${colorIndex % 8})`
}
