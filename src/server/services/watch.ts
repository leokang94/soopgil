import { type FSWatcher, watch } from "node:fs"
import { Context, Effect, Layer } from "effect"
import type { SseEvent } from "../../shared/schemas.ts"

// 디바운스 간격 (ms) — git 작업은 여러 파일을 연속으로 쓰므로 묶어서 처리
const DEBOUNCE_MS = 300

type SseWriter = ReadableStreamDefaultController<Uint8Array>

// 루트별 SSE 구독자 목록 — 쓰기 서비스와 Watch 서비스가 공유
const subscribers = new Map<string, Set<SseWriter>>()

function broadcast(root: string, event: SseEvent): void {
  const subs = subscribers.get(root)
  if (!subs || subs.size === 0) return
  const enc = new TextEncoder()
  const data = enc.encode(`data: ${JSON.stringify(event)}\n\n`)
  for (const ctrl of subs) {
    try {
      ctrl.enqueue(data)
    } catch {
      // 연결이 끊긴 구독자는 조용히 제거
      subs.delete(ctrl)
    }
  }
}

// Watch 서비스 — FS 변경을 감시하고 SSE 로 브로드캐스트
class WatchService extends Context.Service<
  WatchService,
  {
    // 루트 디렉터리 감시 시작 (이미 감시 중이면 no-op)
    readonly watchRoot: (root: string) => Effect.Effect<void>
    // SSE 구독자 등록 — 반환된 ReadableStream을 응답에 사용한다
    readonly subscribe: (root: string) => Effect.Effect<ReadableStream<Uint8Array>>
  }
>()("soopgil/Watch") {}

export { WatchService }

export const WatchServiceLive = Layer.effect(
  WatchService,
  Effect.sync(() => {
    // 루트별 watcher 인스턴스 — 중복 감시 방지
    const watchers = new Map<string, FSWatcher>()

    const watchRoot = (root: string): Effect.Effect<void> =>
      Effect.sync(() => {
        if (watchers.has(root)) return

        // 디바운스 타이머 — refs 변경과 workdir 변경을 구분
        let refsTimer: ReturnType<typeof setTimeout> | undefined
        let workdirTimer: ReturnType<typeof setTimeout> | undefined

        const gitDir = `${root}/.git`
        const watcher = watch(root, { recursive: true }, (_, filename) => {
          if (!filename) return
          const isGit = filename.startsWith(".git/") || filename.startsWith(".git\\")
          if (isGit) {
            clearTimeout(refsTimer)
            refsTimer = setTimeout(() => broadcast(root, { type: "refs", root }), DEBOUNCE_MS)
          } else {
            clearTimeout(workdirTimer)
            workdirTimer = setTimeout(() => broadcast(root, { type: "workdir", root }), DEBOUNCE_MS)
          }
        })

        // .git 디렉터리 자체도 감시 (다른 worktree에서의 ref 변경 감지)
        try {
          const gitWatcher = watch(gitDir, { recursive: true }, () => {
            clearTimeout(refsTimer)
            refsTimer = setTimeout(() => broadcast(root, { type: "refs", root }), DEBOUNCE_MS)
          })
          watchers.set(`${root}:git`, gitWatcher)
        } catch {
          // .git이 파일(linked worktree)인 경우 무시
        }

        watchers.set(root, watcher)
      })

    const subscribe = (root: string): Effect.Effect<ReadableStream<Uint8Array>> =>
      Effect.sync(() => {
        let ctrl: SseWriter | undefined
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            ctrl = controller
            if (!subscribers.has(root)) subscribers.set(root, new Set())
            subscribers.get(root)?.add(controller)
            // 연결 확인용 초기 ping
            const enc = new TextEncoder()
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: "ping" })}\n\n`))
          },
          cancel() {
            if (ctrl) subscribers.get(root)?.delete(ctrl)
          },
        })
        return stream
      })

    return { watchRoot, subscribe }
  }),
)
