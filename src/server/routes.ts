import { Effect, Schema } from "effect"
import type { ReviewRequest, SelectionData } from "../shared/schemas.ts"
import { ReviewRequestSchema, SelectionDataSchema } from "../shared/schemas.ts"
import { PluginsService } from "./services/plugins.ts"
import { SelectionService } from "./services/selection.ts"
import { SnapshotService } from "./services/snapshot.ts"
import { WatchService } from "./services/watch.ts"

const decodeSelectionData = Schema.decodeUnknownSync(SelectionDataSchema)
const decodeReviewRequest = Schema.decodeUnknownSync(ReviewRequestSchema)

// 에러를 항상 Response로 변환 — R 타입을 보존해야 각 라우트의 서비스 요구사항이 유지된다
function okOrError<A, R>(
  eff: Effect.Effect<A, unknown, R>,
  toResponse: (a: A) => Response,
): Effect.Effect<Response, never, R> {
  return Effect.gen(function* () {
    const result = yield* Effect.exit(eff)
    if (result._tag === "Success") return toResponse(result.value)
    return new Response(String(result.cause), { status: 500 })
  }) as Effect.Effect<Response, never, R>
}

// GET /api/snapshot?root=<path>&skip=<n>
export const snapshotRoute = (
  url: URL,
): Effect.Effect<Response, never, SnapshotService | SelectionService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    if (!root) return new Response("root 파라미터 필요", { status: 400 })
    const skip = Number(url.searchParams.get("skip") ?? "0") || 0
    // limit: live refresh 시 이미 로드된 수만큼 재요청 (서버에서 최대 5000으로 클램프)
    const limitRaw = url.searchParams.get("limit")
    const limit = limitRaw != null ? Number(limitRaw) || 0 : undefined

    const snapshot = yield* SnapshotService
    const selection = yield* SelectionService

    const selExit = yield* Effect.exit(selection.read(root))
    const selData: SelectionData = selExit._tag === "Success" ? (selExit.value ?? {}) : {}

    return yield* okOrError(snapshot.getSnapshot(root, selData, skip, limit), (data) =>
      Response.json(data),
    )
  })

// GET /api/selection?root=<path>
export const getSelectionRoute = (url: URL): Effect.Effect<Response, never, SelectionService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    if (!root) return new Response("root 파라미터 필요", { status: 400 })
    const svc = yield* SelectionService
    return yield* okOrError(svc.read(root), (data) => Response.json(data ?? {}))
  })

// PUT /api/selection?root=<path>  body: SelectionData
export const putSelectionRoute = (
  url: URL,
  req: Request,
): Effect.Effect<Response, never, SelectionService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    if (!root) return new Response("root 파라미터 필요", { status: 400 })

    const json = yield* Effect.promise(() => req.json())
    let body: SelectionData
    try {
      body = decodeSelectionData(json)
    } catch {
      return new Response("유효하지 않은 선택 데이터", { status: 400 })
    }

    const svc = yield* SelectionService
    return yield* okOrError(svc.write(root, body.branches ?? null, body.previous ?? null), () =>
      Response.json({ ok: true }),
    )
  })

// GET /api/review/targets
export const reviewTargetsRoute: Effect.Effect<Response, never, PluginsService> = Effect.gen(
  function* () {
    const plugins = yield* PluginsService
    return yield* okOrError(plugins.reviewTargets(), (targets) => Response.json(targets))
  },
)

// POST /api/review/send  body: ReviewRequest
export const reviewSendRoute = (req: Request): Effect.Effect<Response, never, PluginsService> =>
  Effect.gen(function* () {
    const json = yield* Effect.promise(() => req.json())
    let body: ReviewRequest
    try {
      body = decodeReviewRequest(json)
    } catch {
      return new Response("유효하지 않은 리뷰 요청", { status: 400 })
    }
    const plugins = yield* PluginsService
    return yield* okOrError(plugins.sendReview(body.targetId, body.message), () =>
      Response.json({ ok: true }),
    )
  })

// GET /api/watch?root=<path>  → SSE
export const watchRoute = (url: URL): Effect.Effect<Response, never, WatchService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    if (!root) return new Response("root 파라미터 필요", { status: 400 })

    const watch = yield* WatchService
    yield* watch.watchRoot(root)
    const stream = yield* watch.subscribe(root)

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    })
  })
