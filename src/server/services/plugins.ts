import { mkdir, writeFile } from "node:fs/promises"
import { platform, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Context, Effect, Layer } from "effect"
import type { Plugin, ReviewTarget, ReviewTargetProvider } from "../../plugins/index.ts"
import { ReviewSendError } from "../../plugins/index.ts"
import { ConfigService } from "./config.ts"

// ── 내장 타겟: 클립보드 ────────────────────────────────────────────────────

function clipboardCommand(): [string, string[]] {
  if (platform() === "darwin") return ["pbcopy", []]
  if (process.env.WAYLAND_DISPLAY) return ["wl-copy", []]
  return ["xclip", ["-selection", "clipboard"]]
}

export interface ClipboardWriter {
  write: (text: string) => Promise<void>
}

export const defaultClipboardWriter: ClipboardWriter = {
  write: async (text) => {
    const [cmd, args] = clipboardCommand()
    const proc = Bun.spawn([cmd, ...args], { stdin: "pipe", stdout: "ignore", stderr: "ignore" })
    proc.stdin?.write(text)
    proc.stdin?.end()
    await proc.exited
    if (proc.exitCode !== 0) throw new Error(`${cmd} 종료 코드: ${proc.exitCode}`)
  },
}

function makeClipboardProvider(clipboard: ClipboardWriter): ReviewTargetProvider {
  return {
    targets: () =>
      Effect.succeed([
        { id: "clipboard", label: "Copy to clipboard", group: "Built-in" } satisfies ReviewTarget,
      ]),
    send: (targetId, message) => {
      if (targetId !== "clipboard") {
        return Effect.fail(new ReviewSendError(targetId, "알 수 없는 타겟"))
      }
      return Effect.tryPromise({
        try: () => clipboard.write(message),
        catch: (e) => new ReviewSendError(targetId, String(e)),
      })
    },
  }
}

// ── 내장 타겟: 파일 저장 ───────────────────────────────────────────────────

function makeFileProvider(): ReviewTargetProvider {
  return {
    targets: () =>
      Effect.succeed([
        { id: "file", label: "Save to file", group: "Built-in" } satisfies ReviewTarget,
      ]),
    send: (targetId, message) => {
      if (targetId !== "file") {
        return Effect.fail(new ReviewSendError(targetId, "알 수 없는 타겟"))
      }
      return Effect.tryPromise({
        try: async () => {
          const dir = join(tmpdir(), "soopgil-review")
          await mkdir(dir, { recursive: true })
          const ts = new Date().toISOString().replace(/[:.]/g, "-")
          await writeFile(join(dir, `review-${ts}.md`), message, "utf-8")
        },
        catch: (e) => new ReviewSendError(targetId, String(e)),
      })
    },
  }
}

// ── 플러그인 서비스 ────────────────────────────────────────────────────────

class PluginsService extends Context.Service<
  PluginsService,
  {
    readonly reviewTargets: () => Effect.Effect<ReadonlyArray<ReviewTarget>>
    readonly sendReview: (targetId: string, message: string) => Effect.Effect<void, ReviewSendError>
  }
>()("soopgil/Plugins") {}

export { PluginsService }

export function makePluginsLayer(
  clipboard: ClipboardWriter = defaultClipboardWriter,
): Layer.Layer<PluginsService, never, ConfigService> {
  return Layer.effect(
    PluginsService,
    Effect.gen(function* () {
      const config = yield* ConfigService
      const cfg = yield* config.get()

      const providers: ReviewTargetProvider[] = [
        makeClipboardProvider(clipboard),
        makeFileProvider(),
      ]

      for (const name of cfg.plugins) {
        // 플러그인 경로는 런타임에 결정되므로 dynamic import가 필요하다.
        // try/catch는 Effect.gen 안에서 yield* 실패를 잡지 못하므로 Effect.exit으로 처리한다.
        const path = name.includes("/")
          ? resolve(name)
          : new URL(`../../../plugins/${name}/index.ts`, import.meta.url).pathname
        const loadExit = yield* Effect.exit(
          Effect.promise(() => import(path) as Promise<{ default?: Plugin }>),
        )
        if (loadExit._tag === "Success") {
          if (loadExit.value.default?.reviewTargets)
            providers.push(loadExit.value.default.reviewTargets)
        } else {
          console.error(`플러그인 로드 실패 (${name}):`, loadExit.cause)
        }
      }

      const reviewTargets = (): Effect.Effect<ReadonlyArray<ReviewTarget>> =>
        Effect.gen(function* () {
          const all: ReviewTarget[] = []
          for (const p of providers) {
            const ts = yield* p.targets()
            all.push(...ts)
          }
          return all
        })

      const sendReview = (
        targetId: string,
        message: string,
      ): Effect.Effect<void, ReviewSendError> =>
        Effect.gen(function* () {
          for (const p of providers) {
            const ts = yield* p.targets()
            if (ts.some((t) => t.id === targetId)) {
              return yield* p.send(targetId, message)
            }
          }
          return yield* Effect.fail(new ReviewSendError(targetId, "타겟을 찾을 수 없음"))
        })

      return { reviewTargets, sendReview }
    }),
  )
}

export const PluginsServiceLive = makePluginsLayer()
