import type { SelectionData } from "./schemas.ts"

// gg의 selection.go와 동일한 로직 — 양쪽이 같은 파일을 읽고 써야 한다

export const SELECTION_PATH = ".git-graph/selection.json"

// Focus: 선택이 없거나 정확히 [@main, @current] 순열인 경우
export function isFocus(branches: readonly string[] | null | undefined): boolean {
  if (!branches || branches.length === 0) return true
  if (branches.length === 2) {
    return (
      (branches[0] === "@main" && branches[1] === "@current") ||
      (branches[0] === "@current" && branches[1] === "@main")
    )
  }
  return false
}

// All: 정확히 [@all] 한 항목만 있는 경우
export function isAll(branches: readonly string[] | null | undefined): boolean {
  return !!(branches && branches.length === 1 && branches[0] === "@all")
}

// 상태 표시줄 레이블 — gg의 ViewLabel과 동일
export function viewLabel(branches: readonly string[] | null | undefined): string {
  if (isFocus(branches)) return "Focus"
  if (isAll(branches)) return "All"
  return `${branches?.length} branches`
}

// 선택 파일의 절대 경로
export function selectionPath(worktreeRoot: string): string {
  return `${worktreeRoot}/${SELECTION_PATH}`
}

// 파일 JSON을 SelectionData로 파싱 — 실패 시 null (gg와 동일)
export function parseSelectionFile(text: string): SelectionData | null {
  try {
    const data = JSON.parse(text)
    if (typeof data !== "object" || data === null) return null
    const branches = Array.isArray(data.branches)
      ? (data.branches as unknown[]).filter(
          (b): b is string => typeof b === "string" && b.length > 0,
        )
      : null
    const previous = Array.isArray(data.previous)
      ? (data.previous as unknown[]).filter(
          (b): b is string => typeof b === "string" && b.length > 0,
        )
      : null
    if (!branches || branches.length === 0) return null
    return previous?.length ? { branches, previous } : { branches }
  } catch {
    return null
  }
}

// SelectionData를 파일에 직렬화 — 빈 배열은 키 자체를 생략 (gg의 omitempty와 동일)
export function serializeSelection(
  branches: readonly string[] | null | undefined,
  previous?: readonly string[] | null,
): string | null {
  const data: Record<string, string[]> = {}
  if (Array.isArray(branches) && branches.length > 0) data.branches = [...branches]
  if (Array.isArray(previous) && previous.length > 0) data.previous = [...previous]
  if (Object.keys(data).length === 0) return null
  return JSON.stringify(data)
}
