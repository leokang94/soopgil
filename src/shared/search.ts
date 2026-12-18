// gg의 그래프 검색 로직 포팅
// search.js의 스마트케이스 규칙 적용: 대문자가 있으면 대소문자 구분

import type { CommitRow } from "./schemas.ts"

export type SearchScope = "unified" | "branch" | "message"

export const SEARCH_SCOPES: readonly SearchScope[] = ["unified", "branch", "message"]

/** 범위별 한국어 레이블 (gg의 Label()과 동일) */
export function scopeLabel(scope: SearchScope): string {
  switch (scope) {
    case "branch":
      return "브랜치"
    case "message":
      return "커밋 메시지"
    default:
      return "통합"
  }
}

/** Tab 키로 범위 순환: 통합 → 브랜치 → 커밋 메시지 → 통합 */
export function nextScope(scope: SearchScope): SearchScope {
  const idx = SEARCH_SCOPES.indexOf(scope)
  return SEARCH_SCOPES[(idx + 1) % SEARCH_SCOPES.length] ?? "unified"
}

/**
 * 스마트케이스 포함 검사: 쿼리에 대문자가 있으면 대소문자 구분,
 * 그렇지 않으면 대소문자 무시 (search.js와 동일한 규칙)
 */
export function smartcaseContains(text: string, query: string): boolean {
  if (!query) return false
  const caseSensitive = query !== query.toLowerCase()
  if (caseSensitive) {
    return text.includes(query)
  }
  return text.toLowerCase().includes(query.toLowerCase())
}

/**
 * 커밋이 쿼리+범위 조건에 맞는지 판정.
 * 통합: shortHash + hash + subject + author + 모든 ref 이름
 * 브랜치: ref 이름만
 * 커밋 메시지: subject만
 */
export function matchesCommit(commit: CommitRow, query: string, scope: SearchScope): boolean {
  if (!query) return false
  switch (scope) {
    case "branch":
      return commit.refs.some((r) => smartcaseContains(r.name, query))
    case "message":
      return smartcaseContains(commit.subject, query)
    default: {
      // unified: hash + subject + author + 모든 ref 이름
      const refNames = commit.refs.map((r) => r.name).join(" ")
      const text = `${commit.shortHash} ${commit.hash} ${commit.subject} ${commit.author} ${refNames}`
      return smartcaseContains(text, query)
    }
  }
}

/**
 * 범위별 클립보드 복사 값 (gg의 searchScopeMatchValue와 동일):
 * 통합 → 전체 해시, 브랜치 → 매치된 ref 이름, 커밋 메시지 → subject
 */
export function copyValue(commit: CommitRow, query: string, scope: SearchScope): string {
  switch (scope) {
    case "branch": {
      // 쿼리와 일치하는 첫 번째 ref 이름
      const q = query.toLowerCase()
      const caseSensitive = query !== q
      const ref = commit.refs.find((r) =>
        caseSensitive ? r.name.includes(query) : r.name.toLowerCase().includes(q),
      )
      return ref?.name ?? ""
    }
    case "message":
      return commit.subject
    default:
      return commit.hash
  }
}

/**
 * commits 배열에서 쿼리+범위에 맞는 행 인덱스 목록 반환 (gg의 executeSearch와 동일).
 * 첫 매치는 현재 커서 위치(cursorIdx)에서 가장 가까운 것부터 (전방 우선, wrap).
 */
export function executeSearch(
  commits: readonly CommitRow[],
  query: string,
  scope: SearchScope,
): number[] {
  if (!query) return []
  const matches: number[] = []
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i]
    if (c && matchesCommit(c, query, scope)) matches.push(i)
  }
  return matches
}

/**
 * 현재 매치 인덱스에서 step(+1 또는 -1)만큼 이동, wrap-around.
 * 매치가 없으면 -1 반환.
 */
export function stepMatch(count: number, index: number, step: 1 | -1): number {
  if (!count) return -1
  if (index < 0) return step > 0 ? 0 : count - 1
  return (index + step + count) % count
}
