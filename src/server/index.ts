import { Layer, ManagedRuntime } from "effect"
import { isAuthenticated, tryTokenExchange, unauthorized } from "./auth.ts"
import {
  getSelectionRoute,
  putSelectionRoute,
  reviewSendRoute,
  reviewTargetsRoute,
  snapshotRoute,
  watchRoute,
} from "./routes.ts"
import { ConfigServiceLive } from "./services/config.ts"
import { GitServiceLive } from "./services/git.ts"
import { PluginsServiceLive } from "./services/plugins.ts"
import { SelectionServiceLive } from "./services/selection.ts"
import { SnapshotServiceLive } from "./services/snapshot.ts"
import { WatchServiceLive } from "./services/watch.ts"

export interface ServerOptions {
  port: number
  token: string
  // BunFile をそのまま Response に渡せる (Blob の派生)
  staticFiles?: Map<string, Bun.BunFile>
}

const AppLayer = Layer.mergeAll(
  GitServiceLive,
  SnapshotServiceLive.pipe(Layer.provide(GitServiceLive)),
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

async function serveStatic(url: URL, staticFiles?: Map<string, Bun.BunFile>): Promise<Response> {
  const reqPath = url.pathname === "/" ? "/index.html" : url.pathname
  const key = reqPath.startsWith("/") ? reqPath.slice(1) : reqPath

  if (staticFiles) {
    const file = staticFiles.get(key)
    if (!file) return new Response("Not found", { status: 404 })
    return new Response(file, { headers: { "Content-Type": guessMime(key) } })
  }

  const filePath = new URL(`../../dist/client/${key}`, import.meta.url)
  const file = Bun.file(filePath)
  if (!(await file.exists())) {
    const index = Bun.file(new URL("../../dist/client/index.html", import.meta.url))
    if (await index.exists()) return new Response(index)
    return new Response("Not found", { status: 404 })
  }
  return new Response(file)
}

export async function startServer(
  opts: ServerOptions,
): Promise<{ port: number; stop: () => void }> {
  const runtime = ManagedRuntime.make(AppLayer)

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    async fetch(req): Promise<Response> {
      const url = new URL(req.url)

      if (url.pathname === "/health") return Response.json({ ok: true })

      const exchanged = tryTokenExchange(req, opts.token)
      if (exchanged) return exchanged

      if (url.pathname.startsWith("/api/")) {
        if (!isAuthenticated(req, opts.token)) return unauthorized()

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
        if (url.pathname === "/api/watch" && req.method === "GET")
          return runtime.runPromise(watchRoute(url))

        return new Response("Not found", { status: 404 })
      }

      return serveStatic(url, opts.staticFiles)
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
