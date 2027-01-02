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
  // origin 의 HEAD 가 가리키는지. 모든 Ref 에 있지만 생략하면 false 로 본다
  originHead: Schema.optionalKey(Schema.Boolean),
  synced: Schema.optionalKey(Schema.Boolean),
  isDefault: Schema.optionalKey(Schema.Boolean),
})
export type Ref = typeof RefSchema.Type

// ── Uncommitted 개수 ─────────────────────────────────────────────────────────────

export const UncommittedSchema = Schema.Struct({
  staged: Schema.Number,
  unstaged: Schema.Number,
  untracked: Schema.Number,
  conflicts: Schema.Number,
})
export type Uncommitted = typeof UncommittedSchema.Type

// ── 커밋 행 ──────────────────────────────────────────────────────────────────────

export const UNCOMMITTED = "uncommitted"

export const CommitRowSchema = Schema.Struct({
  hash: Schema.String,
  shortHash: Schema.String,
  parents: Schema.Array(Schema.String),
  author: Schema.String,
  authorEmail: Schema.String,
  authorAvatar: Schema.optionalKey(Schema.String),
  authorDate: Schema.Number,
  commitDate: Schema.Number,
  subject: Schema.String,
  refs: Schema.Array(RefSchema),
  uncommitted: Schema.optionalKey(UncommittedSchema),
})
export type CommitRow = typeof CommitRowSchema.Type

// ── repo snapshot ────────────────────────────────────────────────────────────────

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

// ── 커밋 상세 ────────────────────────────────────────────────────────────────────

export const CommitDetailSchema = Schema.Struct({
  hash: Schema.String,
  shortHash: Schema.String,
  parents: Schema.Array(Schema.String),
  author: Schema.String,
  authorEmail: Schema.String,
  authorAvatar: Schema.optionalKey(Schema.String),
  authorDate: Schema.Number,
  committer: Schema.String,
  committerEmail: Schema.String,
  commitDate: Schema.Number,
  subject: Schema.String,
  body: Schema.String,
  refs: Schema.Array(RefSchema),
})
export type CommitDetail = typeof CommitDetailSchema.Type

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

// ── SSE 이벤트 ───────────────────────────────────────────────────────────────────

export const SseEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("refs"), root: Schema.String }),
  Schema.Struct({ type: Schema.Literal("workdir"), root: Schema.String }),
  Schema.Struct({ type: Schema.Literal("ping") }),
])
export type SseEvent = typeof SseEventSchema.Type

// ── 서버 상태 파일 ───────────────────────────────────────────────────────────────

export const ServerStateSchema = Schema.Struct({
  pid: Schema.Number,
  port: Schema.Number,
  token: Schema.String,
})
export type ServerState = typeof ServerStateSchema.Type

// ── 클라이언트 설정 ────────────────────────────────────────────────────────────

export const THEMES = ["forest", "contrast", "dracula"] as const
export const ThemeSchema = Schema.Literals(THEMES)
export type Theme = typeof ThemeSchema.Type

export const APPEARANCES = ["system", "light", "dark"] as const
export const AppearanceSchema = Schema.Literals(APPEARANCES)
export type Appearance = typeof AppearanceSchema.Type

export const ClientConfigSchema = Schema.Struct({
  files: Schema.Literals(["tree", "flat"] as const),
  theme: ThemeSchema,
  appearance: AppearanceSchema,
})
export type ClientConfig = typeof ClientConfigSchema.Type

// ── 설정 메뉴 ──────────────────────────────────────────────────────────────────

// editor: 문자열이면 OS opener 로 여는 URL 템플릿, 배열이면 실행할 명령. {path}{line}{col} 를 채운다
export const EditorSchema = Schema.Union([Schema.String, Schema.Array(Schema.String)])
export type Editor = typeof EditorSchema.Type

export const SettingsSchema = Schema.Struct({
  plugins: Schema.Array(Schema.String),
  open: Schema.Array(Schema.String),
  files: Schema.Literals(["tree", "flat"] as const),
  editor: EditorSchema,
  theme: ThemeSchema,
  appearance: AppearanceSchema,
})
export type Settings = typeof SettingsSchema.Type

// PUT /api/config — 보낸 키만 덮어쓴다. t 키처럼 한 값만 바꾸는 저장이 먼저 읽어 둔 snapshot 으로
// 다른 키(editor·plugins …)를 되돌리지 않게 한다
export const SettingsPatchSchema = Schema.Struct({
  plugins: Schema.optionalKey(SettingsSchema.fields.plugins),
  open: Schema.optionalKey(SettingsSchema.fields.open),
  files: Schema.optionalKey(SettingsSchema.fields.files),
  editor: Schema.optionalKey(EditorSchema),
  theme: Schema.optionalKey(ThemeSchema),
  appearance: Schema.optionalKey(AppearanceSchema),
})
export type SettingsPatch = typeof SettingsPatchSchema.Type

// GET /api/config — 화면에 설정 파일 위치도 보여 준다
export const SettingsResponseSchema = Schema.Struct({
  path: Schema.String,
  settings: SettingsSchema,
})

// POST /api/open — 작업 트리의 파일을 설정한 에디터로 연다
export const OpenRequestSchema = Schema.Struct({
  root: Schema.String,
  path: Schema.String,
  line: Schema.Number,
})
