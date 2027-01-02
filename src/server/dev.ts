// 개발 서버 — Vite HMR 클라이언트 + API 서버를 함께 실행한다
// `bun run dev` 로 실행한다

import { join } from "node:path"
import { createServer } from "vite"
import { startServer } from "./index.ts"
import { injectTheme } from "./inject-theme.ts"
import { loadConfig } from "./services/config.ts"

const API_PORT = 7474
const TOKEN = "dev-token"

// API 서버 시작
const { port } = await startServer({ port: API_PORT, token: TOKEN })
console.log(`API 서버: http://127.0.0.1:${port}/?t=${TOKEN}`)

// Vite 개발 서버 시작 (클라이언트 HMR). index.html 은 Vite 가 직접 주므로 빌드 서버처럼 테마를 여기서 심는다 —
// 없으면 theme-state 의 signal 이 빈 값으로 시작한다
const vite = await createServer({
  configFile: join(import.meta.dir, "../../vite.config.ts"),
  server: { port: 7373 },
  plugins: [
    {
      name: "soopgil-theme",
      transformIndexHtml: async (html, ctx) =>
        injectTheme(
          html,
          await loadConfig(),
          new URL(ctx.originalUrl ?? "/", "http://localhost").searchParams,
        ),
    },
  ],
})
await vite.listen()
vite.printUrls()
