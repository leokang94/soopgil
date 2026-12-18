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
      "/api": "http://127.0.0.1:7474",
      "/health": "http://127.0.0.1:7474",
    },
  },
})
