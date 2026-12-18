// Effect + Schema 기반 클라이언트 API — 타입 안전 fetch + 디코드
import { Cause, Effect, Exit, Schema } from "effect"
import { type RepoSnapshot, RepoSnapshotSchema } from "../shared/schemas.ts"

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
