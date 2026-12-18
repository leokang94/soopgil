// 그래프 레인 색상 팔레트 — 8가지 뚜렷한 색, 어두운 배경에서 가독성 최우선
export const LANE_COLORS = [
  "#f7c948", // 0 황금
  "#7ec8e3", // 1 하늘
  "#f4845f", // 2 주황
  "#7bba7b", // 3 연두
  "#c778dd", // 4 보라
  "#e06c75", // 5 빨강
  "#56b6c2", // 6 청록
  "#abb2bf", // 7 회색
] as const

/** colorIndex → CSS 색상 문자열; -1이거나 범위 초과 시 기본 회색 반환 */
export function laneColor(colorIndex: number): string {
  if (colorIndex < 0 || colorIndex >= LANE_COLORS.length) return "#abb2bf"
  return LANE_COLORS[colorIndex] ?? "#abb2bf"
}
