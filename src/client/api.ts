// Effect + Schema 기반 클라이언트 API — 타입 안전 fetch + 디코드
import { Cause, Effect, Exit, Schema } from "effect"
import {
  type ChangeGroup,
  ChangesSnapshotSchema,
  type ChangesTarget,
  DiffResponseSchema,
  type DiscardRequest,
  targetParams,
} from "../shared/changes.ts"
import {
  ClientConfigSchema,
  type CommitDetail,
  CommitDetailSchema,
  type RepoSnapshot,
  RepoSnapshotSchema,
  ReviewTargetSchema,
  type SettingsPatch,
  SettingsResponseSchema,
} from "../shared/schemas.ts"

export class ApiError {
  readonly _tag = "ApiError"
  constructor(
    readonly message: string,
    readonly status: number,
  ) {}
}

export type FetchError = ApiError

/** GET /api/snapshot?root=...&skip=...&limit=... */
export function fetchSnapshot(
  root: string,
  skip = 0,
  limit?: number,
): Effect.Effect<RepoSnapshot, ApiError> {
  return Effect.gen(function* () {
    const params = new URLSearchParams({ root, skip: String(skip) })
    if (limit != null) params.set("limit", String(limit))

    const res = yield* Effect.tryPromise({
      try: () => fetch(`/api/snapshot?${params}`),
      catch: (e) => new ApiError(String(e), 0),
    })

    if (!res.ok) {
      const text = yield* Effect.tryPromise({
        try: () => res.text(),
        catch: () => new ApiError("읽기 실패", res.status),
      })
      return yield* Effect.fail(new ApiError(text || "서버 오류", res.status))
    }

    const json: unknown = yield* Effect.tryPromise({
      try: () => res.json() as Promise<unknown>,
      catch: (e) => new ApiError(String(e), 0),
    })

    return yield* Effect.try({
      try: () => Schema.decodeUnknownSync(RepoSnapshotSchema)(json),
      catch: (e) => new ApiError(String(e), 0),
    })
  })
}

/** PUT /api/selection?root=... body: { branches?, previous? } */
export function putSelection(
  root: string,
  branches: readonly string[] | null,
  previous?: readonly string[] | null,
): Effect.Effect<void, ApiError> {
  return Effect.gen(function* () {
    const body: Record<string, string[]> = {}
    if (branches && branches.length > 0) body.branches = [...branches]
    if (previous && previous.length > 0) body.previous = [...previous]

    const res = yield* Effect.tryPromise({
      try: () =>
        fetch(`/api/selection?root=${encodeURIComponent(root)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      catch: (e) => new ApiError(String(e), 0),
    })

    if (!res.ok) {
      return yield* Effect.fail(new ApiError("선택 저장 실패", res.status))
    }
  })
}

/** Effect<A, ApiError>를 실행하고 { ok, data } | { ok, error } 로 변환 */
export type FetchResult<A> =
  { readonly ok: true; readonly data: A } | { readonly ok: false; readonly error: string }

export async function runFetch<A>(effect: Effect.Effect<A, ApiError>): Promise<FetchResult<A>> {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isFailure(exit)) {
    const raw = Cause.squash(exit.cause)
    const msg =
      raw != null && typeof raw === "object" && "message" in raw ? String(raw.message) : String(raw)
    return { ok: false, error: msg }
  }
  return { ok: true, data: exit.value }
}

// ── Changes·review (M3–M5) ───────────────────────────────────────────────────

// 실패 응답은 서버가 준 본문(git stderr 등)을 그대로 메시지로 쓴다
function request(url: string, init?: RequestInit): Effect.Effect<Response, ApiError> {
  return Effect.gen(function* () {
    const res = yield* Effect.tryPromise({
      try: () => fetch(url, init),
      catch: (e) => new ApiError(String(e), 0),
    })
    if (res.ok) return res
    const text = yield* Effect.promise(() => res.text().catch(() => ""))
    return yield* Effect.fail(new ApiError(text || `HTTP ${res.status}`, res.status))
  })
}

function getJson<A>(url: string, schema: Schema.Codec<A, unknown>): Effect.Effect<A, ApiError> {
  return request(url).pipe(
    Effect.flatMap((res) =>
      Effect.tryPromise({
        try: () => res.json() as Promise<unknown>,
        catch: (e) => new ApiError(String(e), 0),
      }),
    ),
    Effect.flatMap((json) =>
      Effect.try({
        try: () => Schema.decodeUnknownSync(schema)(json),
        catch: (e) => new ApiError(String(e), 0),
      }),
    ),
  )
}

function postJson(
  path: string,
  body: unknown,
  method: "POST" | "PUT" = "POST",
): Effect.Effect<unknown, ApiError> {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).pipe(Effect.flatMap((res) => Effect.promise(() => res.json() as Promise<unknown>)))
}

function fileParams(root: string, target: ChangesTarget, file: FileRef): URLSearchParams {
  const params = targetParams(target, new URLSearchParams({ root }))
  params.set("group", file.group)
  params.set("path", file.path)
  if (file.oldPath) params.set("oldPath", file.oldPath)
  return params
}

export interface FileRef {
  readonly group: ChangeGroup
  readonly path: string
  readonly oldPath?: string
}

export const fetchChanges = (root: string, target: ChangesTarget) =>
  getJson(
    `/api/changes?${targetParams(target, new URLSearchParams({ root }))}`,
    ChangesSnapshotSchema,
  )

export const fetchDiff = (root: string, target: ChangesTarget, file: FileRef, context: number) => {
  const params = fileParams(root, target, file)
  params.set("context", String(context))
  return getJson(`/api/diff?${params}`, DiffResponseSchema)
}

export function blobUrl(
  root: string,
  target: ChangesTarget,
  file: FileRef,
  side: "old" | "new",
): string {
  const params = fileParams(root, target, file)
  params.set("side", side)
  return `/api/blob?${params}`
}

export const stagePaths = (root: string, paths: readonly string[]) =>
  postJson("/api/stage", { root, paths })
export const unstagePaths = (root: string, paths: readonly string[]) =>
  postJson("/api/unstage", { root, paths })
export const applyPatch = (root: string, patch: string, reverse: boolean) =>
  postJson("/api/apply", { root, patch, reverse })
export const discardFiles = (root: string, files: DiscardRequest["files"]) =>
  postJson("/api/discard", { root, files })
export const commitIndex = (root: string, message: string) =>
  postJson("/api/commit", { root, message })

export const fetchReviewTargets = () =>
  getJson("/api/review/targets", Schema.Array(ReviewTargetSchema))
export const sendReview = (targetId: string, message: string) =>
  postJson("/api/review/send", { targetId, message })

export const fetchClientConfig = () => getJson("/api/client-config", ClientConfigSchema)

export const fetchSettings = () => getJson("/api/config", SettingsResponseSchema)
// 보낸 키만 저장한다 — 설정 메뉴는 전체를, t 키는 appearance 만 보낸다
export const saveSettings = (patch: SettingsPatch) => postJson("/api/config", patch, "PUT")
export const openInEditor = (root: string, path: string, line: number) =>
  postJson("/api/open", { root, path, line })

/** GET /api/commit?root=...&rev=... — CommitDetail */
export const fetchCommitDetail = (
  root: string,
  rev: string,
): Effect.Effect<CommitDetail, ApiError> =>
  getJson(`/api/commit?${new URLSearchParams({ root, rev })}`, CommitDetailSchema)
