import { resolve as resolvePath } from "node:path"
import { Effect, Schema } from "effect"
import {
  ApplyRequestSchema,
  type ChangeGroup,
  ChangeGroupSchema,
  type ChangesTarget,
  CommitRequestSchema,
  DiscardRequestSchema,
  PathsRequestSchema,
  parseTargetParams,
} from "../shared/changes.ts"
import { editorArgv } from "../shared/editor.ts"
import type { ReviewRequest, SelectionData } from "../shared/schemas.ts"
import {
  ClientConfigSchema,
  CommitDetailSchema,
  OpenRequestSchema,
  ReviewRequestSchema,
  SelectionDataSchema,
  SettingsPatchSchema,
  SettingsResponseSchema,
} from "../shared/schemas.ts"
import { type ChangesError, ChangesService, type FileRef } from "./services/changes.ts"
import { CommitDetailService } from "./services/commit-detail.ts"
import { ConfigService, configPath } from "./services/config.ts"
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

// ── Changes (M3·M4) ──────────────────────────────────────────────────────────

const decodePaths = Schema.decodeUnknownSync(PathsRequestSchema)
const decodeApply = Schema.decodeUnknownSync(ApplyRequestSchema)
const decodeDiscard = Schema.decodeUnknownSync(DiscardRequestSchema)
const decodeCommit = Schema.decodeUnknownSync(CommitRequestSchema)
const decodeGroup = Schema.decodeUnknownSync(ChangeGroupSchema)

// ChangesError 는 자기 HTTP 상태를 갖는다 — 입력 오류는 400, git 실패는 409
function changesResponse<A, R>(
  eff: Effect.Effect<A, ChangesError, R>,
  toResponse: (a: A) => Response,
): Effect.Effect<Response, never, R> {
  return eff.pipe(
    Effect.map(toResponse),
    Effect.catchTag("ChangesError", (e) =>
      Effect.succeed(new Response(e.message, { status: e.status })),
    ),
  )
}

interface FileQuery {
  root: string
  target: ChangesTarget
  file: FileRef
}

// /api/diff·/api/blob 공통 query — 빠진 값은 null 로 알려 400 을 돌려준다
function fileQuery(url: URL): FileQuery | null {
  const p = url.searchParams
  const root = p.get("root")
  const target = parseTargetParams(p)
  const path = p.get("path")
  const group = p.get("group")
  if (!root || !target || !path || !group) return null
  let decoded: ChangeGroup
  try {
    decoded = decodeGroup(group)
  } catch {
    return null
  }
  const oldPath = p.get("oldPath")
  return { root, target, file: { group: decoded, path, ...(oldPath ? { oldPath } : {}) } }
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
}

// GET /api/changes?root=&<targetParams>
export const changesRoute = (url: URL): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    const target = parseTargetParams(url.searchParams)
    if (!root || !target) return new Response("root·대상 파라미터 필요", { status: 400 })
    const svc = yield* ChangesService
    return yield* changesResponse(svc.snapshot(root, target), (s) => Response.json(s))
  })

// GET /api/diff?root=&<targetParams>&group=&path=&oldPath=&context=
export const diffRoute = (url: URL): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const q = fileQuery(url)
    if (!q) return new Response("root·대상·group·path 파라미터 필요", { status: 400 })
    const context = Number(url.searchParams.get("context") ?? "3")
    if (!Number.isInteger(context) || context < 0) {
      return new Response("context 는 0 이상의 정수", { status: 400 })
    }
    const svc = yield* ChangesService
    return yield* changesResponse(svc.diff(q.root, q.target, q.file, context), (d) =>
      Response.json(d),
    )
  })

// GET /api/blob?...&side=old|new
export const blobRoute = (url: URL): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const q = fileQuery(url)
    const side = url.searchParams.get("side")
    if (!q || (side !== "old" && side !== "new")) {
      return new Response("root·대상·group·path·side 파라미터 필요", { status: 400 })
    }
    const svc = yield* ChangesService
    const ext = q.file.path.slice(q.file.path.lastIndexOf(".") + 1).toLowerCase()
    return yield* changesResponse(svc.blob(q.root, q.target, q.file, side), (bytes) =>
      bytes
        ? new Response(bytes, {
            headers: { "Content-Type": MIME[ext] ?? "application/octet-stream" },
          })
        : new Response("Not found", { status: 404 }),
    )
  })

// POST 본문을 schema 로 읽는다 — 형식이 틀리면 400
function readBody<A>(req: Request, decode: (u: unknown) => A): Effect.Effect<A | null> {
  return Effect.promise(() => req.json().catch(() => null)).pipe(
    Effect.map((json) => {
      try {
        return decode(json)
      } catch {
        return null
      }
    }),
  )
}

const invalid = () => new Response("유효하지 않은 요청 본문", { status: 400 })
const ok = () => Response.json({ ok: true })

export const stageRoute = (
  req: Request,
  mode: "stage" | "unstage",
): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodePaths)
    if (!body) return invalid()
    const svc = yield* ChangesService
    return yield* changesResponse(svc[mode](body.root, body.paths), ok)
  })

export const applyRoute = (req: Request): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodeApply)
    if (!body) return invalid()
    const svc = yield* ChangesService
    return yield* changesResponse(svc.apply(body.root, body.patch, body.reverse), ok)
  })

export const discardRoute = (req: Request): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodeDiscard)
    if (!body) return invalid()
    const svc = yield* ChangesService
    return yield* changesResponse(svc.discard(body.root, body.files), ok)
  })

export const commitRoute = (req: Request): Effect.Effect<Response, never, ChangesService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodeCommit)
    if (!body) return invalid()
    const svc = yield* ChangesService
    return yield* changesResponse(svc.commit(body.root, body.message), (sha) =>
      Response.json({ sha }),
    )
  })

// GET /api/client-config — 클라이언트가 시작 시 한 번 읽는 설정
export const clientConfigRoute: Effect.Effect<Response, never, ConfigService> = Effect.gen(
  function* () {
    const cfg = yield* ConfigService
    const config = yield* cfg.get()
    const encodeClientConfig = Schema.encodeSync(ClientConfigSchema)
    return Response.json(
      encodeClientConfig({
        files: config.files,
        theme: config.theme,
        appearance: config.appearance,
      }),
    )
  },
)

// GET /api/config — 설정 메뉴가 현재 값과 파일 위치를 읽는다
export const getConfigRoute: Effect.Effect<Response, never, ConfigService> = Effect.gen(
  function* () {
    const cfg = yield* ConfigService
    const settings = yield* cfg.get()
    return Response.json(
      Schema.encodeSync(SettingsResponseSchema)({ path: configPath(), settings }),
    )
  },
)

const decodeSettingsPatch = Schema.decodeUnknownSync(SettingsPatchSchema)

// PUT /api/config — 설정 메뉴와 t 키의 저장. 보낸 키만 바꾼다
export const putConfigRoute = (req: Request): Effect.Effect<Response, never, ConfigService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodeSettingsPatch)
    if (!body) return invalid()
    const cfg = yield* ConfigService
    yield* cfg.save(body)
    return ok()
  })

const decodeOpen = Schema.decodeUnknownSync(OpenRequestSchema)

// POST /api/open — 작업 트리의 파일을 설정한 editor 로 연다. repo 밖 경로나 없는 파일은 거절한다
export const openRoute = (req: Request): Effect.Effect<Response, never, ConfigService> =>
  Effect.gen(function* () {
    const body = yield* readBody(req, decodeOpen)
    if (!body) return invalid()
    const abs = resolvePath(body.root, body.path)
    if (!abs.startsWith(`${resolvePath(body.root)}/`)) {
      return new Response("repo 밖의 경로는 열 수 없습니다", { status: 400 })
    }
    if (!(yield* Effect.promise(() => Bun.file(abs).exists()))) {
      return new Response(`작업 트리에 ${body.path} 가 없습니다`, { status: 404 })
    }
    const cfg = yield* (yield* ConfigService).get()
    const argv = editorArgv(cfg.editor, cfg.open, { path: abs, line: body.line, col: 1 })
    // editor 는 서버보다 오래 살 수 있으니 기다리지 않고 떼어 낸다
    Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref()
    return ok()
  })

// GET /api/commit?root=<path>&rev=<rev> — 커밋 상세 (CommitDetail)
export const commitDetailRoute = (url: URL): Effect.Effect<Response, never, CommitDetailService> =>
  Effect.gen(function* () {
    const root = url.searchParams.get("root")
    const rev = url.searchParams.get("rev")
    if (!root || !rev) return new Response("root·rev 파라미터 필요", { status: 400 })
    const svc = yield* CommitDetailService
    const result = yield* Effect.exit(svc.getDetail(root, rev))
    if (result._tag === "Success") {
      return Response.json(Schema.encodeSync(CommitDetailSchema)(result.value))
    }
    // git show 가 없는 rev 를 거절하면 non-zero — 404 로 돌려준다
    return new Response(String(result.cause), { status: 404 })
  })
