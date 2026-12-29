import { Effect, Layer, ManagedRuntime } from "effect"
import { VERSION } from "../shared/version.ts"
import { isAuthenticated, tryTokenExchange, unauthorized } from "./auth.ts"
import { injectTheme } from "./inject-theme.ts"
import {
  applyRoute,
  blobRoute,
  changesRoute,
  clientConfigRoute,
  commitDetailRoute,
  commitRoute,
  diffRoute,
  discardRoute,
  getConfigRoute,
  getSelectionRoute,
  openRoute,
  putConfigRoute,
  putSelectionRoute,
  reviewSendRoute,
  reviewTargetsRoute,
  snapshotRoute,
  stageRoute,
  watchRoute,
} from "./routes.ts"
import { ChangesServiceLive } from "./services/changes.ts"
import { CommitDetailServiceLive } from "./services/commit-detail.ts"
import type { SoopgilConfig } from "./services/config.ts"
import { ConfigService, ConfigServiceLive } from "./services/config.ts"
import { GitServiceLive } from "./services/git.ts"
import { PluginsServiceLive } from "./services/plugins.ts"
import { SelectionServiceLive } from "./services/selection.ts"
import { SnapshotServiceLive } from "./services/snapshot.ts"
import { WatchServiceLive } from "./services/watch.ts"
// 빌드 시 pack-client.ts 가 채우는 에셋 맵 — bun build --compile 이 이 파일을 추적해서
// `with { type: "file" }` 임포트를 바이너리에 내장한다.
// 비어 있으면 디스크 기반 서빙으로 폴백한다.
import { staticFiles as bundledFiles } from "./static-files.ts"

export interface ServerOptions {
  port: number
  token: string
  // 테스트에서 직접 주입할 때 사용; 없으면 bundledFiles 가 사용됨
  staticFiles?: Map<string, string>
}

const AppLayer = Layer.mergeAll(
  GitServiceLive,
  SnapshotServiceLive.pipe(Layer.provide(GitServiceLive)),
  ChangesServiceLive.pipe(Layer.provide(GitServiceLive)),
  CommitDetailServiceLive.pipe(Layer.provide(GitServiceLive)),
  SelectionServiceLive,
  WatchServiceLive,
  ConfigServiceLive,
  PluginsServiceLive.pipe(Layer.provide(ConfigServiceLive)),
)

function guessMime(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8"
  if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript"
  if (path.endsWith(".css")) return "text/css"
  if (path.endsWith(".json")) return "application/json"
  if (path.endsWith(".svg")) return "image/svg+xml"
  if (path.endsWith(".png")) return "image/png"
  if (path.endsWith(".woff2")) return "font/woff2"
  return "application/octet-stream"
}

// staticFiles が文字列パス (with { type: "file" } の値) の Map
// サイズ 0 なら dist/client/ をディスクから読む (開発環境・ソース直接実行)
// getConfig は index.html 서빙 시에만 호출한다 — 첫 페인트 테마 주입
async function serveStatic(
  url: URL,
  files: Map<string, string>,
  getConfig: () => Promise<SoopgilConfig>,
): Promise<Response> {
  const reqPath = url.pathname === "/" ? "/index.html" : url.pathname
  const key = reqPath.startsWith("/") ? reqPath.slice(1) : reqPath
  const isHtml = key === "index.html"

  async function htmlResponse(bunFile: { text(): Promise<string> }): Promise<Response> {
    const config = await getConfig()
    return new Response(injectTheme(await bunFile.text(), config), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  }

  if (files.size > 0) {
    const path = files.get(key)
    if (path) {
      if (isHtml) return htmlResponse(Bun.file(path))
      return new Response(Bun.file(path), { headers: { "Content-Type": guessMime(key) } })
    }
    // SPA 폴백: 알 수 없는 경로는 index.html 을 반환 (클라이언트 라우터가 처리)
    const indexPath = files.get("index.html")
    if (indexPath) return htmlResponse(Bun.file(indexPath))
    return new Response("Not found", { status: 404 })
  }

  // 디스크 기반 — 개발 환경 또는 소스에서 직접 실행 시 (new URL 은 바이너리에서 동작하지 않음)
  const file = Bun.file(join(import.meta.dir, "../../dist/client", key))
  if (await file.exists()) {
    if (isHtml) return htmlResponse(file)
    return new Response(file)
  }
  // SPA 폴백
  const index = Bun.file(join(import.meta.dir, "../../dist/client/index.html"))
  if (await index.exists()) return htmlResponse(index)
  return new Response("Not found", { status: 404 })
}

function join(...parts: string[]): string {
  // path.join 대신 단순 구현 — 의존성 없이
  return parts.join("/").replace(/\/+/g, "/")
}

export async function startServer(
  opts: ServerOptions,
): Promise<{ port: number; stop: () => void }> {
  const runtime = ManagedRuntime.make(AppLayer)
  // 주입된 맵 우선, 없으면 빌드 시 내장된 맵 사용
  const files = opts.staticFiles ?? bundledFiles

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    async fetch(req): Promise<Response> {
      const url = new URL(req.url)

      // 헬스 체크 — 인증 불필요. CLI 가 version 으로 업그레이드 전의 옛 서버를 가려낸다
      if (url.pathname === "/health") return Response.json({ ok: true, version: VERSION })

      // 토큰 교환 (?t=TOKEN → 쿠키 설정 후 리다이렉트)
      const exchanged = tryTokenExchange(req, opts.token)
      if (exchanged) return exchanged

      // 쿠키 인증 — API 와 클라이언트 모두 필요
      if (!isAuthenticated(req, opts.token)) return unauthorized()

      if (url.pathname.startsWith("/api/")) {
        if (url.pathname === "/api/snapshot" && req.method === "GET")
          return runtime.runPromise(snapshotRoute(url))
        if (url.pathname === "/api/selection" && req.method === "GET")
          return runtime.runPromise(getSelectionRoute(url))
        if (url.pathname === "/api/selection" && req.method === "PUT")
          return runtime.runPromise(putSelectionRoute(url, req))
        if (url.pathname === "/api/review/targets" && req.method === "GET")
          return runtime.runPromise(reviewTargetsRoute)
        if (url.pathname === "/api/review/send" && req.method === "POST")
          return runtime.runPromise(reviewSendRoute(req))
        if (url.pathname === "/api/changes" && req.method === "GET")
          return runtime.runPromise(changesRoute(url))
        if (url.pathname === "/api/diff" && req.method === "GET")
          return runtime.runPromise(diffRoute(url))
        if (url.pathname === "/api/blob" && req.method === "GET")
          return runtime.runPromise(blobRoute(url))
        if (url.pathname === "/api/stage" && req.method === "POST")
          return runtime.runPromise(stageRoute(req, "stage"))
        if (url.pathname === "/api/unstage" && req.method === "POST")
          return runtime.runPromise(stageRoute(req, "unstage"))
        if (url.pathname === "/api/apply" && req.method === "POST")
          return runtime.runPromise(applyRoute(req))
        if (url.pathname === "/api/discard" && req.method === "POST")
          return runtime.runPromise(discardRoute(req))
        if (url.pathname === "/api/commit" && req.method === "GET")
          return runtime.runPromise(commitDetailRoute(url))
        if (url.pathname === "/api/commit" && req.method === "POST")
          return runtime.runPromise(commitRoute(req))
        if (url.pathname === "/api/watch" && req.method === "GET")
          return runtime.runPromise(watchRoute(url))
        if (url.pathname === "/api/client-config" && req.method === "GET")
          return runtime.runPromise(clientConfigRoute)
        if (url.pathname === "/api/config" && req.method === "GET")
          return runtime.runPromise(getConfigRoute)
        if (url.pathname === "/api/config" && req.method === "PUT")
          return runtime.runPromise(putConfigRoute(req))
        if (url.pathname === "/api/open" && req.method === "POST")
          return runtime.runPromise(openRoute(req))
        return new Response("Not found", { status: 404 })
      }

      return serveStatic(url, files, () =>
        runtime.runPromise(Effect.flatMap(ConfigService, (svc) => svc.get())),
      )
    },
    error(err) {
      console.error("서버 오류:", err)
      return new Response("Internal Server Error", { status: 500 })
    },
  })

  const actualPort = server.port ?? opts.port

  return {
    port: actualPort,
    stop: () => {
      server.stop(true)
      void runtime.dispose()
    },
  }
}
