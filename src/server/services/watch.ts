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

// 루트별 감시 상태 — 타이머, watcher 인스턴스, 미처리 workdir 경로 집합
interface RootState {
  watchers: FSWatcher[]
  refsTimer: ReturnType<typeof setTimeout> | undefined
  workdirTimer: ReturnType<typeof setTimeout> | undefined
  // 디바운스 창 동안 쌓인 workdir 변경 경로 (루트 기준 상대 경로)
  pendingWorkdir: Set<string>
}

// 루트별 감시 상태 — 모듈 레벨 싱글턴
const rootStates = new Map<string, RootState>()

// 테스트에서 lifecycle 검증을 위해 노출
export const watchedRootsCount = (): number => rootStates.size

// git 명령을 직접 실행 — GitService 의존 없이 watch 레이어 내부에서만 사용
async function spawnGit(
  cwd: string,
  args: string[],
  stdin?: string,
): Promise<{ out: string; exitCode: number }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "ignore",
    stdin: stdin !== undefined ? new TextEncoder().encode(stdin) : "ignore",
  })
  const out = await new Response(proc.stdout).text()
  const exitCode = await proc.exited
  return { out: out.trim(), exitCode }
}

// linked worktree 대응 — gitDir 과 commonDir 을 절대 경로로 해결
// linked worktree: gitDir = <commonDir>/worktrees/<name>, commonDir = 공용 .git 디렉터리
// 일반 checkout: gitDir = commonDir = <root>/.git
async function resolveGitDirs(root: string): Promise<{ gitDir: string; commonDir: string }> {
  const { out } = await spawnGit(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir",
    "--git-common-dir",
  ])
  const lines = out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
  return { gitDir: lines[0]!, commonDir: lines[1]! }
}

// 무시되지 않은 경로만 반환 — git check-ignore -z 가 ignored 경로를 출력하고 나머지는 출력하지 않는다
// check-ignore 는 아무것도 무시되지 않으면 exit 1 로 종료하는데, spawnGit 은 exitCode 를 무시하므로 정상 처리된다
async function filterNonIgnored(root: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) return []
  // NUL 구분 형식으로 전달 (-z) — 공백이 있는 경로도 안전하게 처리
  const input = `${paths.join("\0")}\0`
  const { out } = await spawnGit(root, ["check-ignore", "-z", "--stdin"], input)
  const ignored = new Set(out.split("\0").filter(Boolean))
  return paths.filter((p) => !ignored.has(p))
}

// 루트 감시를 완전히 해제 — 마지막 구독자가 떠날 때 호출
function teardownRoot(root: string): void {
  const state = rootStates.get(root)
  if (!state) return
  clearTimeout(state.refsTimer)
  clearTimeout(state.workdirTimer)
  for (const w of state.watchers) w.close()
  rootStates.delete(root)
  // 구독자 맵도 함께 정리 — 재구독 시 새로 생성됨
  subscribers.delete(root)
}

// 감시 시작 — gitDir/commonDir 를 받아서 watcher 를 등록
function setupRoot(root: string, gitDir: string, commonDir: string): void {
  if (rootStates.has(root)) return

  const state: RootState = {
    watchers: [],
    refsTimer: undefined,
    workdirTimer: undefined,
    pendingWorkdir: new Set(),
  }
  rootStates.set(root, state)

  const scheduleRefs = () => {
    clearTimeout(state.refsTimer)
    state.refsTimer = setTimeout(() => broadcast(root, { type: "refs", root }), DEBOUNCE_MS)
  }

  // workdir 디바운스 — 창이 닫힐 때 모인 경로를 check-ignore 로 걸러낸다
  const scheduleWorkdir = (filename: string) => {
    state.pendingWorkdir.add(filename)
    clearTimeout(state.workdirTimer)
    state.workdirTimer = setTimeout(() => {
      const paths = [...state.pendingWorkdir]
      state.pendingWorkdir.clear()
      if (paths.length === 0) return
      filterNonIgnored(root, paths).then((nonIgnored) => {
        if (nonIgnored.length > 0) broadcast(root, { type: "workdir", root })
      })
    }, DEBOUNCE_MS)
  }

  // ── 1. worktree 루트 감시 (workdir 변경) ──────────────────────────────────
  const rootWatcher = watch(root, { recursive: true }, (_, filename) => {
    if (!filename) return
    // .git 디렉터리/파일 하위 변경은 workdir 이벤트 대상이 아님
    if (filename === ".git" || filename.startsWith(".git/")) return
    scheduleWorkdir(filename)
  })
  state.watchers.push(rootWatcher)

  // ── 2. gitDir 감시 (refs 변경) ────────────────────────────────────────────
  // objects/ 는 git add·gc 가 대량 쓰기를 발생시키므로 무시
  const gitDirWatcher = watch(gitDir, { recursive: true }, (_, filename) => {
    if (!filename) return
    if (filename.startsWith("objects/")) return
    scheduleRefs()
  })
  state.watchers.push(gitDirWatcher)

  // ── 3. commonDir 감시 (linked worktree 에서 refs/ 등이 여기에 있음) ────────
  // commonDir == gitDir 이면 이미 위에서 감시 중이므로 추가하지 않는다.
  // gitDir 감시가 worktrees/<ours>/ 를 커버하므로 commonDir 에서는 worktrees/ 를 통째로 무시한다.
  if (commonDir !== gitDir) {
    const commonWatcher = watch(commonDir, { recursive: true }, (_, filename) => {
      if (!filename) return
      if (filename.startsWith("objects/")) return
      if (filename.startsWith("worktrees/")) return
      scheduleRefs()
    })
    state.watchers.push(commonWatcher)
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
    const watchRoot = (root: string): Effect.Effect<void> =>
      Effect.promise(async () => {
        // 이미 감시 중이면 no-op — 여러 탭이 같은 루트를 열어도 watcher 는 하나
        if (rootStates.has(root)) return
        const { gitDir, commonDir } = await resolveGitDirs(root)
        // resolveGitDirs 가 비동기이므로 완료 후 다시 확인 — 동시 호출 경쟁 방지
        if (rootStates.has(root)) return
        setupRoot(root, gitDir, commonDir)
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
            // 마지막 구독자가 떠나면 해당 루트의 watcher 를 해제한다
            const remaining = subscribers.get(root)?.size ?? 0
            if (remaining === 0) teardownRoot(root)
          },
        })
        return stream
      })

    return { watchRoot, subscribe }
  }),
)
