import { describe, expect, it } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { ConfigService, ConfigServiceLive } from "../src/server/services/config.ts"

// XDG_CONFIG_HOME 를 임시 디렉토리로 override 하고 config 를 읽는다
async function readConfig(
  raw: unknown,
): Promise<{ files: "tree" | "flat"; plugins: readonly string[]; open: readonly string[] }> {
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
