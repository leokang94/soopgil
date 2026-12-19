import { Schema } from "effect"

// Changes view 의 API contract — server(routes)와 client 가 같은 정의를 쓴다

// ── 대상 ─────────────────────────────────────────────────────────────────────

// working: 작업 트리(staged·unstaged·untracked·conflict), commit: 한 commit 과 first parent,
// range: 두 rev 사이. mergeBase 는 `a...b` 표기 — from 대신 merge-base(from, to) 에서 비교한다
export type ChangesTarget =
  | { readonly kind: "working" }
  | { readonly kind: "commit"; readonly rev: string }
  | {
      readonly kind: "range"
      readonly from: string
      readonly to: string
      readonly mergeBase: boolean
    }

// `a..b` / `a...b` 를 range 대상으로 — CLI `soopgil diff <a>..<b>` 와 URL `range=` 가 같은 규칙을 쓴다
export function parseRange(range: string): ChangesTarget | null {
  const three = range.indexOf("...")
  if (three > 0 && three + 3 < range.length) {
    return {
      kind: "range",
      from: range.slice(0, three),
      to: range.slice(three + 3),
      mergeBase: true,
    }
  }
  const two = range.indexOf("..")
  if (two > 0 && two + 2 < range.length) {
    return { kind: "range", from: range.slice(0, two), to: range.slice(two + 2), mergeBase: false }
  }
  return null
}

// 대상을 query 로 — GET /api/changes·/api/diff·/api/blob 이 같은 키를 쓴다
export function targetParams(
  target: ChangesTarget,
  params = new URLSearchParams(),
): URLSearchParams {
  params.set("kind", target.kind)
  if (target.kind === "commit") params.set("rev", target.rev)
  if (target.kind === "range") {
    params.set("from", target.from)
    params.set("to", target.to)
    if (target.mergeBase) params.set("mergeBase", "1")
  }
  return params
}

export function parseTargetParams(params: URLSearchParams): ChangesTarget | null {
  const kind = params.get("kind")
  if (kind === "working") return { kind }
  const rev = params.get("rev")
  if (kind === "commit" && rev) return { kind, rev }
  const from = params.get("from")
  const to = params.get("to")
  if (kind === "range" && from && to) {
    return { kind, from, to, mergeBase: params.get("mergeBase") === "1" }
  }
  return null
}

// ── 파일 목록 ─────────────────────────────────────────────────────────────────

// commit/range 대상의 파일은 모두 "commit" 그룹이다
export const ChangeGroupSchema = Schema.Literals([
  "staged",
  "unstaged",
  "untracked",
  "conflict",
  "commit",
] as const)
export type ChangeGroup = typeof ChangeGroupSchema.Type

export const ChangeFileSchema = Schema.Struct({
  // 같은 path 가 staged·unstaged 양쪽에 있을 수 있으므로 group 과 묶은 안정 id
  id: Schema.String,
  path: Schema.String,
  // rename/copy 의 원래 경로
  oldPath: Schema.optionalKey(Schema.String),
  group: ChangeGroupSchema,
  // git 의 한 글자 status: A M D R C T U ?
  status: Schema.String,
  // binary 면 null
  added: Schema.NullOr(Schema.Number),
  deleted: Schema.NullOr(Schema.Number),
  binary: Schema.Boolean,
  // 확장자로 판정한 이미지 — image diff 를 /api/blob 로 그린다
  image: Schema.Boolean,
})
export type ChangeFile = typeof ChangeFileSchema.Type

// GET /api/changes?root=&<targetParams>
export const ChangesSnapshotSchema = Schema.Struct({
  root: Schema.String,
  // 화면 제목 — commit 이면 subject, range 면 `a..b`, working 이면 "Working tree"
  title: Schema.String,
  // 해석된 비교 끝점 (commit/range). root commit 의 base 는 empty tree
  base: Schema.NullOr(Schema.String),
  head: Schema.NullOr(Schema.String),
  // working 대상에서 commit 가능 여부 판단용 (staged 파일 존재 + HEAD 유무)
  hasHead: Schema.Boolean,
  files: Schema.Array(ChangeFileSchema),
})
export type ChangesSnapshot = typeof ChangesSnapshotSchema.Type

// GET /api/diff?root=&<targetParams>&group=&path=&oldPath=&context=<n>
// context 가 크면(예: 999999) 파일 전체가 context 로 와서 context expansion 에 쓴다.
// 서버는 크기 상한을 넘으면 잘라서 truncated=true 로 알린다
export const DiffResponseSchema = Schema.Struct({
  patch: Schema.String,
  truncated: Schema.Boolean,
})
export type DiffResponse = typeof DiffResponseSchema.Type

// GET /api/blob?root=&<targetParams>&group=&path=&oldPath=&side=old|new → 원본 바이트(Content-Type 추정)
// 해당 쪽에 파일이 없으면 404

// ── 작업 트리 변경 (M4) ───────────────────────────────────────────────────────

// POST /api/stage, POST /api/unstage — 파일 단위
export const PathsRequestSchema = Schema.Struct({
  root: Schema.String,
  paths: Schema.Array(Schema.String),
})
export type PathsRequest = typeof PathsRequestSchema.Type

// POST /api/apply — hunk 단위 stage(reverse=false)·unstage(reverse=true). 항상 index 에만 적용한다
export const ApplyRequestSchema = Schema.Struct({
  root: Schema.String,
  patch: Schema.String,
  reverse: Schema.Boolean,
})
export type ApplyRequest = typeof ApplyRequestSchema.Type

// POST /api/discard — 파일 단위, client 가 확인을 받은 뒤에만 보낸다
export const DiscardRequestSchema = Schema.Struct({
  root: Schema.String,
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      oldPath: Schema.optionalKey(Schema.String),
      group: ChangeGroupSchema,
      status: Schema.String,
    }),
  ),
})
export type DiscardRequest = typeof DiscardRequestSchema.Type

// POST /api/commit → { sha }
export const CommitRequestSchema = Schema.Struct({
  root: Schema.String,
  message: Schema.String,
})
export type CommitRequest = typeof CommitRequestSchema.Type
