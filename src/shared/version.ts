// package.json 이 version 의 single source of truth 다 — 빌드 시 바이너리에 inline 되어
// `--version` 과 /health 가 같은 값을 쓴다. CLI 는 이 값으로 옛 서버를 알아본다.
import pkg from "../../package.json" with { type: "json" }

export const VERSION: string = pkg.version
