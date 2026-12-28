import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Context, Effect, Layer } from "effect"
import { DEFAULT_EDITOR } from "../../shared/editor.ts"
import type { Settings, SettingsPatch } from "../../shared/schemas.ts"

// 설정 메뉴가 고치는 값과 같은 모양이다 — plugins(내장 이름 또는 절대 경로), open(브라우저 opener),
// files(파일 목록 기본 보기), editor(파일을 여는 URL·명령 템플릿)
// theme(팔레트), appearance(밝기 모드)
export type SoopgilConfig = Settings

export const DEFAULT_CONFIG: SoopgilConfig = {
  plugins: [],
  open: process.platform === "darwin" ? ["open"] : ["xdg-open"],
  files: "tree",
  editor: DEFAULT_EDITOR,
  theme: "forest",
  appearance: "system",
}

export function configPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg || join(homedir(), ".config")
  return join(base, "soopgil", "config.json")
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : null

/** 손으로 고친 파일도 읽을 수 있게 키마다 따로 검사하고, 틀린 키만 기본값으로 둔다 */
export function parseConfig(raw: unknown): SoopgilConfig {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>
  const open = strings(r.open)
  const editorList = strings(r.editor)
  return {
    plugins: strings(r.plugins) ?? DEFAULT_CONFIG.plugins,
    open: open && open.length > 0 ? open : DEFAULT_CONFIG.open,
    files: r.files === "flat" || r.files === "tree" ? r.files : DEFAULT_CONFIG.files,
    editor:
      typeof r.editor === "string" && r.editor.length > 0
        ? r.editor
        : editorList && editorList.length > 0
          ? editorList
          : DEFAULT_CONFIG.editor,
    theme:
      r.theme === "contrast" || r.theme === "dracula" || r.theme === "forest"
        ? r.theme
        : DEFAULT_CONFIG.theme,
    appearance:
      r.appearance === "light" || r.appearance === "dark" || r.appearance === "system"
        ? r.appearance
        : DEFAULT_CONFIG.appearance,
  }
}

async function readRaw(): Promise<Record<string, unknown>> {
  const file = Bun.file(configPath())
  if (!(await file.exists())) return {}
  try {
    const raw = JSON.parse(await file.text())
    return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

/** 지금 파일의 설정 — dev 서버가 index.html 에 테마를 심을 때도 쓴다 */
export const loadConfig = async (): Promise<SoopgilConfig> => parseConfig(await readRaw())

// 저장은 파일을 읽고 고쳐 다시 쓴다 — 두 탭의 저장이 겹쳐 서로의 키를 지우지 않게 한 줄로 세운다
let writes: Promise<void> = Promise.resolve()
function writePatch(patch: SettingsPatch): Promise<void> {
  const run = writes.then(async () => {
    const path = configPath()
    await mkdir(dirname(path), { recursive: true })
    // Bun.write 는 경로를 그대로 열어 쓰므로 dotfiles 가 건 symlink 도 깨지지 않는다
    await Bun.write(path, `${JSON.stringify({ ...(await readRaw()), ...patch }, null, 2)}\n`)
  })
  writes = run.catch(() => {})
  return run
}

class ConfigService extends Context.Service<
  ConfigService,
  {
    readonly get: () => Effect.Effect<SoopgilConfig>
    // 설정 메뉴와 t 키의 저장 — 보낸 키만 덮어쓰고 모르는 키·보내지 않은 키는 남긴다
    readonly save: (patch: SettingsPatch) => Effect.Effect<void>
  }
>()("soopgil/Config") {}

export { ConfigService }

export const ConfigServiceLive = Layer.succeed(ConfigService, {
  // 요청마다 다시 읽는다 — 설정 메뉴나 손으로 고친 값이 서버 재시작 없이 바로 반영된다
  get: () => Effect.promise(loadConfig),
  save: (patch) => Effect.promise(() => writePatch(patch)),
})
