import { Schema } from "effect"

// ── 선택 (gg 호환) ──────────────────────────────────────────────────────────

export const SelectionDataSchema = Schema.Struct({
  branches: Schema.optionalKey(Schema.Array(Schema.String)),
  previous: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type SelectionData = typeof SelectionDataSchema.Type

// ── Ref ──────────────────────────────────────────────────────────────────────

export const RefTypeSchema = Schema.Literals(["branch", "remote", "tag", "head"] as const)
export type RefType = typeof RefTypeSchema.Type

export const RefSchema = Schema.Struct({
  type: RefTypeSchema,
  name: Schema.String,
  hash: Schema.String,
  current: Schema.Boolean,
  // origin の HEAD ターゲット; すべての Ref に存在するが省略時は false 扱い
  originHead: Schema.optionalKey(Schema.Boolean),
  synced: Schema.optionalKey(Schema.Boolean),
  isDefault: Schema.optionalKey(Schema.Boolean),
})
export type Ref = typeof RefSchema.Type

// ── Uncommitted カウント ───────────────────────────────────────────────────────

export const UncommittedSchema = Schema.Struct({
  staged: Schema.Number,
  unstaged: Schema.Number,
  untracked: Schema.Number,
  conflicts: Schema.Number,
})
export type Uncommitted = typeof UncommittedSchema.Type

// ── コミット行 ───────────────────────────────────────────────────────────────

export const UNCOMMITTED = "uncommitted"

export const CommitRowSchema = Schema.Struct({
  hash: Schema.String,
  shortHash: Schema.String,
  parents: Schema.Array(Schema.String),
  author: Schema.String,
  authorDate: Schema.Number,
  commitDate: Schema.Number,
  subject: Schema.String,
  refs: Schema.Array(RefSchema),
  uncommitted: Schema.optionalKey(UncommittedSchema),
})
export type CommitRow = typeof CommitRowSchema.Type

// ── リポジトリスナップショット ────────────────────────────────────────────────

export const RepoSnapshotSchema = Schema.Struct({
  root: Schema.String,
  branch: Schema.optionalKey(Schema.String),
  head: Schema.optionalKey(Schema.String),
  originHead: Schema.optionalKey(Schema.String),
  mainBranch: Schema.String,
  localBranches: Schema.Array(Schema.String),
  selection: SelectionDataSchema,
  // gg picker 와 같이 remote 브랜치도 고를 수 있어야 한다 (`<remote>/<name>`, 정렬됨)
  remoteBranches: Schema.Array(Schema.String),
  commits: Schema.Array(CommitRowSchema),
  hasMore: Schema.Boolean,
})
export type RepoSnapshot = typeof RepoSnapshotSchema.Type

// ── Review ────────────────────────────────────────────────────────────────────

export const ReviewTargetSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  group: Schema.optionalKey(Schema.String),
})
export type ReviewTargetEncoded = typeof ReviewTargetSchema.Type

export const ReviewRequestSchema = Schema.Struct({
  targetId: Schema.String,
  message: Schema.String,
})
export type ReviewRequest = typeof ReviewRequestSchema.Type

// ── SSE イベント ──────────────────────────────────────────────────────────────

export const SseEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("refs"), root: Schema.String }),
  Schema.Struct({ type: Schema.Literal("workdir"), root: Schema.String }),
  Schema.Struct({ type: Schema.Literal("ping") }),
])
export type SseEvent = typeof SseEventSchema.Type

// ── サーバ状態ファイル ─────────────────────────────────────────────────────────

export const ServerStateSchema = Schema.Struct({
  pid: Schema.Number,
  port: Schema.Number,
  token: Schema.String,
})
export type ServerState = typeof ServerStateSchema.Type

// ── 클라이언트 설정 ────────────────────────────────────────────────────────────

export const ClientConfigSchema = Schema.Struct({
  files: Schema.Literals(["tree", "flat"] as const),
})
export type ClientConfig = typeof ClientConfigSchema.Type
