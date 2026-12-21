import { homedir } from "node:os"
import { join } from "node:path"
import { Context, Effect, Layer } from "effect"

export interface SoopgilConfig {
  // 플러그인 목록: 내장 이름 또는 절대 경로
  readonly plugins: readonly string[]
  // 브라우저 열기 커맨드 (기본: ["open"] on macOS, ["xdg-open"] on Linux)
  readonly open: readonly string[]
  // 파일 목록 기본 표시 모드
  readonly files: "tree" | "flat"
}

const DEFAULT_CONFIG: SoopgilConfig = {
  plugins: [],
  open: process.platform === "darwin" ? ["open"] : ["xdg-open"],
  files: "tree",
}

function configPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg || join(homedir(), ".config")
  return join(base, "soopgil", "config.json")
}

class ConfigService extends Context.Service<
  ConfigService,
  {
    readonly get: () => Effect.Effect<SoopgilConfig>
  }
>()("soopgil/Config") {}

export { ConfigService }

export const ConfigServiceLive = Layer.effect(
  ConfigService,
  Effect.sync(() => {
    // 설정은 서버 시작 시 한 번만 읽는다
    const get = (): Effect.Effect<SoopgilConfig> =>
      Effect.promise(async () => {
        try {
          const file = Bun.file(configPath())
          if (!(await file.exists())) return DEFAULT_CONFIG
          const raw = JSON.parse(await file.text())
          return {
            plugins: Array.isArray(raw?.plugins)
              ? (raw.plugins as unknown[]).filter((p): p is string => typeof p === "string")
              : DEFAULT_CONFIG.plugins,
            open: Array.isArray(raw?.open)
              ? (raw.open as unknown[]).filter((p): p is string => typeof p === "string")
              : DEFAULT_CONFIG.open,
            files:
              raw?.files === "flat" || raw?.files === "tree" ? raw.files : DEFAULT_CONFIG.files,
          }
        } catch {
          return DEFAULT_CONFIG
        }
      })

    return { get }
  }),
)
