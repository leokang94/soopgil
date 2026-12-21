import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vite"

// 클라이언트는 Vite가 빌드, API 호출은 개발 서버가 프록시
export default defineConfig({
  plugins: [solid()],
  root: "src/client",
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      // "/api" 로 두면 prefix 매칭이라 client 모듈 `/api.ts` 까지 API 서버로 넘어간다
      "/api/": "http://127.0.0.1:7474",
      "/health": "http://127.0.0.1:7474",
    },
  },
})
