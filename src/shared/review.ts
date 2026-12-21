// diff 줄 선택 → review comment → agent 에게 보낼 메시지. my-git-changes 의 review.js 포트
import type { ChangeGroup } from "./changes.ts"
import { type DiffRow, languageOf } from "./diff.ts"

export interface Selection {
  readonly anchor: string
  readonly focus: string
}

export interface ReviewFile {
  readonly path: string
  readonly oldPath?: string
  readonly group: ChangeGroup
}

export interface ReviewComment {
  readonly path: string
  readonly oldPath?: string
  readonly group: ChangeGroup
  // add 가 있으면 new 쪽(+), del 만 있으면 old 쪽(-), context 만이면 new 쪽 번호, file 은 파일 전체
  readonly side: "+" | "-" | "new" | "file"
  readonly fromLine: number | null
  readonly toLine: number | null
  readonly snippet: string
  readonly text: string
  readonly lang: string | null
}

const MAX_EXCERPT = 40

function isCode(row: DiffRow): boolean {
  return row.kind === "add" || row.kind === "del" || row.kind === "context"
}

/**
 * 화면 순서로 포함 범위를 고른다. 코드 행이 아닌 클릭은 선택을 그대로 두고,
 * 이미 고른 범위 안을 다시 누르면 선택을 해제한다. 행이 사라진 선택은 클릭한 행에서 다시 시작한다.
 */
export function selectRange(
  sel: Selection | null,
  rows: readonly DiffRow[],
  rowId: string,
): Selection | null {
  const clicked = rows.findIndex((row) => row.id === rowId && isCode(row))
  if (clicked < 0) return sel
  if (!sel) return { anchor: rowId, focus: rowId }
  const anchor = rows.findIndex((row) => row.id === sel.anchor && isCode(row))
  const focus = rows.findIndex((row) => row.id === sel.focus && isCode(row))
  if (anchor < 0 || focus < 0) return { anchor: rowId, focus: rowId }
  if (clicked >= Math.min(anchor, focus) && clicked <= Math.max(anchor, focus)) return null
  return { anchor: sel.anchor, focus: rowId }
}

// 선택에 든 행 id — 화면 강조용
export function selectedIds(sel: Selection | null, rows: readonly DiffRow[]): Set<string> {
  if (!sel) return new Set()
  const anchor = rows.findIndex((row) => row.id === sel.anchor)
  const focus = rows.findIndex((row) => row.id === sel.focus)
  if (anchor < 0 || focus < 0) return new Set()
  return new Set(
    rows
      .slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1)
      .filter(isCode)
      .map((row) => row.id),
  )
}

/**
 * 선택한 줄에 다는 comment. 40 줄을 넘는 발췌는 마지막 줄을 생략 안내로 바꾼다.
 * 사용자에게 보일 이유가 있는 실패는 Error 로 던진다.
 */
export function makeComment(
  file: ReviewFile,
  rows: readonly DiffRow[],
  sel: Selection,
  text: string,
): ReviewComment {
  if (!text.trim()) throw new Error("Review comment text cannot be blank.")
  const anchor = rows.findIndex((row) => row.id === sel.anchor && isCode(row))
  const focus = rows.findIndex((row) => row.id === sel.focus && isCode(row))
  if (anchor < 0 || focus < 0) {
    throw new Error("Selected diff lines are no longer available; select them again.")
  }
  const selected = rows.slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1)
  const side: ReviewComment["side"] = selected.some((row) => row.kind === "add")
    ? "+"
    : selected.some((row) => row.kind === "del")
      ? "-"
      : "new"
  let fromLine: number | null = null
  let toLine: number | null = null
  const excerpt: string[] = []
  let excerptLines = 0
  for (const row of selected) {
    if (row.kind === "hunk") {
      if (excerpt.length < MAX_EXCERPT) excerpt.push(row.header ?? row.text)
      excerptLines++
      continue
    }
    if (!isCode(row)) continue
    const number = side === "-" ? row.oldLine : row.newLine
    if (number !== null) {
      if (fromLine === null || number < fromLine) fromLine = number
      if (toLine === null || number > toLine) toLine = number
    }
    if (excerpt.length < MAX_EXCERPT) excerpt.push(row.marker + row.text)
    excerptLines++
  }
  if (excerptLines > MAX_EXCERPT) {
    excerpt.pop()
    excerpt.push(`… ${excerptLines - (MAX_EXCERPT - 1)} more diff lines omitted`)
  }
  if (fromLine === null || toLine === null) {
    throw new Error("Selected diff lines have no line numbers on the review side.")
  }
  return {
    path: file.path,
    ...(file.oldPath ? { oldPath: file.oldPath } : {}),
    group: file.group,
    side,
    fromLine,
    toLine,
    snippet: excerpt.join("\n"),
    text,
    lang: languageOf(file.path),
  }
}

export function makeFileComment(file: ReviewFile, text: string): ReviewComment {
  if (!text.trim()) throw new Error("Review comment text cannot be blank.")
  return {
    path: file.path,
    ...(file.oldPath ? { oldPath: file.oldPath } : {}),
    group: file.group,
    side: "file",
    fromLine: null,
    toLine: null,
    snippet: "",
    text,
    lang: null,
  }
}

// snippet 안의 가장 긴 backtick 열보다 길게 — markdown fence 가 중간에 닫히지 않게
function codeFence(snippet: string): string {
  let longest = 2
  for (const match of snippet.matchAll(/`+/g)) longest = Math.max(longest, match[0].length)
  return "`".repeat(longest + 1)
}

export function reviewMessage(
  queue: readonly ReviewComment[],
  repoBasename: string,
  scope: string,
): string {
  const sections = queue.map((comment) => {
    if (comment.side === "file") {
      const pathDisplay = comment.oldPath ? `${comment.oldPath} → ${comment.path}` : comment.path
      return `### ${pathDisplay} (whole file, ${comment.group})\n\n${comment.text}`
    }
    const fence = codeFence(comment.snippet)
    return `### ${comment.path}:${comment.fromLine}-${comment.toLine}\n\n${fence}${comment.lang ?? ""}\n${comment.snippet}\n${fence}\n\n${comment.text}`
  })
  return [`[review] ${queue.length} comment(s) on ${repoBasename} (${scope})`, ...sections].join(
    "\n\n",
  )
}

/**
 * comment 가 걸린 마지막 행의 index (unified rows 기준).
 * side "+" / "new" → toLine 이 newLine 인 행, "-" → oldLine 인 행, "file" → -1 (상단).
 */
export function commentAnchorIndex(comment: ReviewComment, rows: readonly DiffRow[]): number {
  if (comment.side === "file") return -1
  const line = comment.toLine
  if (line === null) return -1
  if (comment.side === "-") {
    return rows.findIndex((r) => r.oldLine === line && isCode(r))
  }
  return rows.findIndex((r) => r.newLine === line && isCode(r))
}

/**
 * comment 가 걸린 마지막 행의 id (unified rows 기준).
 * "file" → null (상단 처리는 호출부에서).
 */
export function commentAnchorRowId(
  comment: ReviewComment,
  rows: readonly DiffRow[],
): string | null {
  const idx = commentAnchorIndex(comment, rows)
  if (idx < 0) return null
  return rows[idx]?.id ?? null
}

/**
 * 선택 범위에서 화면 순서로 마지막에 있는 행의 id.
 * sel.focus 가 마지막일 수도 있고 sel.anchor 가 마지막일 수도 있다.
 */
export function selectionLastRowId(sel: Selection, rows: readonly DiffRow[]): string | null {
  const anchorIdx = rows.findIndex((r) => r.id === sel.anchor && isCode(r))
  const focusIdx = rows.findIndex((r) => r.id === sel.focus && isCode(r))
  if (anchorIdx < 0 && focusIdx < 0) return null
  const lastIdx = Math.max(anchorIdx, focusIdx)
  return rows[lastIdx]?.id ?? null
}
