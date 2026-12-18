import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { ReviewSendError } from "../src/plugins/index.ts"
import { ConfigServiceLive } from "../src/server/services/config.ts"
import type { ClipboardWriter } from "../src/server/services/plugins.ts"
import { makePluginsLayer, PluginsService } from "../src/server/services/plugins.ts"

// 클립보드를 메모리로 대체하는 테스트 더블
function makeTestClipboard(): ClipboardWriter & { captured: string[] } {
  const captured: string[] = []
  return {
    captured,
    write: async (text) => {
      captured.push(text)
    },
  }
}

function runPlugins<A>(
  clipboard: ClipboardWriter,
  effect: Effect.Effect<A, unknown, PluginsService>,
) {
  const layer = makePluginsLayer(clipboard).pipe(Layer.provide(ConfigServiceLive))
  return Effect.runPromise(effect.pipe(Effect.provide(layer)))
}

describe("review targets: clipboard", () => {
  it("내장 타겟 목록에 clipboard와 file 모두 포함", async () => {
    const cb = makeTestClipboard()
    const targets = await runPlugins(
      cb,
      PluginsService.use((s) => s.reviewTargets()),
    )
    expect(targets.some((t) => t.id === "clipboard")).toBe(true)
    expect(targets.some((t) => t.id === "file")).toBe(true)
  })

  it("clipboard 타겟으로 메시지를 전송하면 ClipboardWriter.write가 호출됨", async () => {
    const cb = makeTestClipboard()
    await runPlugins(
      cb,
      PluginsService.use((s) => s.sendReview("clipboard", "review message")),
    )
    expect(cb.captured).toEqual(["review message"])
  })

  it("알 수 없는 타겟 → ReviewSendError로 실패", async () => {
    const cb = makeTestClipboard()
    await expect(
      runPlugins(
        cb,
        PluginsService.use((s) => s.sendReview("nonexistent", "msg")),
      ),
    ).rejects.toThrow()
  })
})

describe("review targets: 파일 저장", () => {
  let dir: string

  beforeEach(async () => {
    dir = join(tmpdir(), `soopgil-review-${Date.now()}`)
    await mkdir(dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("file 타겟이 기본 목록에 있고 label이 올바름", async () => {
    const cb = makeTestClipboard()
    const targets = await runPlugins(
      cb,
      PluginsService.use((s) => s.reviewTargets()),
    )
    const fileTarget = targets.find((t) => t.id === "file")
    expect(fileTarget?.label).toBe("Save to file")
  })

  it("커스텀 파일 프로바이더 — 임시 디렉터리에 메시지 파일이 생성됨", async () => {
    // 내장 file 타겟은 os.tmpdir()를 사용하므로 직접 프로바이더를 구성해서 테스트 디렉터리에 쓴다
    const fileProvider = {
      targets: () => Effect.succeed([{ id: "file-test", label: "File (test)" }]),
      send: (_targetId: string, message: string) =>
        Effect.tryPromise({
          try: () => writeFile(join(dir, "review.md"), message, "utf-8"),
          catch: (e) => new ReviewSendError("file-test", String(e)),
        }),
    }

    await Effect.runPromise(fileProvider.send("file-test", "my review message"))

    const files = await readdir(dir)
    expect(files).toContain("review.md")
    const content = await readFile(join(dir, "review.md"), "utf-8")
    expect(content).toBe("my review message")
  })
})
