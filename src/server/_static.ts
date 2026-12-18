// 자동 생성 — scripts/pack-client.ts 가 vite build 후 생성함. 수동 편집 금지.

// 클라이언트 에셋 맵 — Bun --compile 시 new URL() 참조로 바이너리에 내장된다
export const staticFiles = new Map<string, Bun.BunFile>([
  ["index.html", Bun.file(new URL("../../dist/client/index.html", import.meta.url))],
  ["assets/index-DkZ_0yxn.js", Bun.file(new URL("../../dist/client/assets/index-DkZ_0yxn.js", import.meta.url))],
])
