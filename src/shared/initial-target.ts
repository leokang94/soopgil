// URL target 파라미터·localStorage·기본값 중 초기 선택 target 을 결정한다 — 순수 함수이므로 테스트가 쉽다
export function pickInitialTarget(
  urlTargetId: string | null | undefined,
  loadedTargetIds: ReadonlySet<string>,
  storedTargetId: string | null | undefined,
): string {
  // URL 파라미터가 로드된 대상 중에 있을 때만 쓴다; 그 외엔 localStorage 값 또는 기본값을 쓴다
  if (urlTargetId && loadedTargetIds.has(urlTargetId)) return urlTargetId
  return storedTargetId ?? "clipboard"
}
