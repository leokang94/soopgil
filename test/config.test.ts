import { describe, expect, it } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import {
  ConfigService,
  ConfigServiceLive,
  type SoopgilConfig,
} from "../src/server/services/config.ts"

// XDG_CONFIG_HOME 를 임시 디렉토리로 override 하고 config 를 읽는다
async function readConfig(raw: unknown): Promise<SoopgilConfig> {
  const tmpBase = mkdtempSync(join(tmpdir(), "sg-cfg-test-"))
  const prevXdg = process.env.XDG_CONFIG_HOME
  if (raw !== null) {
    mkdirSync(join(tmpBase, "soopgil"), { recursive: true })
    writeFileSync(join(tmpBase, "soopgil", "config.json"), JSON.stringify(raw))
  }
  process.env.XDG_CONFIG_HOME = tmpBase
  try {
    return await Effect.runPromise(
      Effect.provide(
        Effect.flatMap(ConfigService, (svc) => svc.get()),
        ConfigServiceLive,
      ),
    )
  } finally {
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = prevXdg
  }
}

describe("config: files 키 파싱", () => {
  it("files: 'tree' — 유효한 값은 그대로 반환", async () => {
    const cfg = await readConfig({ files: "tree" })
    expect(cfg.files).toBe("tree")
  })

  it("files: 'flat' — 유효한 값은 그대로 반환", async () => {
    const cfg = await readConfig({ files: "flat" })
    expect(cfg.files).toBe("flat")
  })

  it("files 키 누락 — 기본값 'tree'", async () => {
    const cfg = await readConfig({})
    expect(cfg.files).toBe("tree")
  })

  it("files: 잘못된 값 — 기본값 'tree' 로 폴백", async () => {
    const cfg = await readConfig({ files: "invalid" })
    expect(cfg.files).toBe("tree")
  })

  it("files: null — 기본값 'tree' 로 폴백", async () => {
    const cfg = await readConfig({ files: null })
    expect(cfg.files).toBe("tree")
  })

  it("config 파일 없음 — 기본값 'tree'", async () => {
    const cfg = await readConfig(null)
    expect(cfg.files).toBe("tree")
  })
})

describe("config: editor 키 파싱", () => {
  it("없으면 VS Code URL 템플릿 — OpenInNvim 같은 vscode:// handler 도 받는다", async () => {
    expect((await readConfig({})).editor).toBe("vscode://file/{path}:{line}:{col}")
  })

  it("문자열은 URL 템플릿, 배열은 명령으로 그대로 둔다", async () => {
    expect((await readConfig({ editor: "zed://file/{path}" })).editor).toBe("zed://file/{path}")
    expect((await readConfig({ editor: ["code", "-g", "{path}"] })).editor).toEqual([
      "code",
      "-g",
      "{path}",
    ])
  })

  it("빈 값·잘못된 타입은 기본값으로 — 열기가 빈 명령을 실행하지 않게", async () => {
    expect((await readConfig({ editor: "" })).editor).toBe("vscode://file/{path}:{line}:{col}")
    expect((await readConfig({ editor: [] })).editor).toBe("vscode://file/{path}:{line}:{col}")
    expect((await readConfig({ editor: 3 })).editor).toBe("vscode://file/{path}:{line}:{col}")
  })
})

describe("config: theme 키 파싱", () => {
  it("유효한 값 'forest' 는 그대로", async () => {
    expect((await readConfig({ theme: "forest" })).theme).toBe("forest")
  })

  it("유효한 값 'contrast' 는 그대로", async () => {
    expect((await readConfig({ theme: "contrast" })).theme).toBe("contrast")
  })

  it("유효한 값 'dracula' 는 그대로", async () => {
    expect((await readConfig({ theme: "dracula" })).theme).toBe("dracula")
  })

  it("theme 키 누락 — 기본값 'forest'", async () => {
    expect((await readConfig({})).theme).toBe("forest")
  })

  it("잘못된 값 — 기본값 'forest' 로 폴백", async () => {
    expect((await readConfig({ theme: "neon" })).theme).toBe("forest")
    expect((await readConfig({ theme: null })).theme).toBe("forest")
    expect((await readConfig({ theme: 42 })).theme).toBe("forest")
  })
})

describe("config: appearance 키 파싱", () => {
  it("유효한 값 'system' 은 그대로", async () => {
    expect((await readConfig({ appearance: "system" })).appearance).toBe("system")
  })

  it("유효한 값 'light' 는 그대로", async () => {
    expect((await readConfig({ appearance: "light" })).appearance).toBe("light")
  })

  it("유효한 값 'dark' 는 그대로", async () => {
    expect((await readConfig({ appearance: "dark" })).appearance).toBe("dark")
  })

  it("appearance 키 누락 — 기본값 'system'", async () => {
    expect((await readConfig({})).appearance).toBe("system")
  })

  it("잘못된 값 — 기본값 'system' 으로 폴백", async () => {
    expect((await readConfig({ appearance: "auto" })).appearance).toBe("system")
    expect((await readConfig({ appearance: false })).appearance).toBe("system")
  })
})
