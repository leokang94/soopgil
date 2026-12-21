import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { WatchService, WatchServiceLive, watchedRootsCount } from "../src/server/services/watch.ts"

// ── 헬퍼 ─────────────────────────────────────────────────────────────────────

async function makeRepo(suffix = ""): Promise<string> {
  const raw = join(tmpdir(), `soopgil-watch-${Date.now()}${suffix}`)
  await mkdir(raw, { recursive: true })
  // macOS: /var/folders → /private/var/folders; realpath 로 git 출력과 일치
  const dir = await realpath(raw)
  await gitCmd(dir, ["init", "-b", "main"])
  await gitCmd(dir, ["config", "user.email", "test@test.com"])
  await gitCmd(dir, ["config", "user.name", "Test"])
  return dir
}

async function gitCmd(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  if (proc.exitCode !== 0) {
    const err = await new Response(proc.stderr).text()
    throw new Error(`git ${args.join(" ")} 실패: ${err}`)
  }
  return out.trimEnd()
}

async function makeCommit(dir: string, message: string): Promise<string> {
  await writeFile(join(dir, `${message.replace(/\s+/g, "-")}.txt`), message)
  await gitCmd(dir, ["add", "-A"])
  await gitCmd(dir, ["commit", "-m", message])
  return gitCmd(dir, ["rev-parse", "HEAD"])
}

// SSE 스트림에서 비-ping 이벤트를 최대 count 개 모은다 — 어서션 전용.
// drain 에는 사용하지 않는다: drain 은 Bun.sleep(700) 으로 처리해 pending read 문제를 피한다.
// releaseLock() 은 이벤트가 도착해 루프가 정상 종료된 뒤에만 호출되므로 pending read 가 없다.
// 실시간 FS watcher + OS 비동기 이벤트 전달 + 프로덕션 debounce setTimeout 을
// fake timer 로 제어할 수 없기 때문에 실제 타임아웃을 사용한다.
async function collectEvents(
  stream: ReadableStream<Uint8Array>,
  count: number,
  timeoutMs = 5000,
): Promise<Array<{ type: string }>> {
  const events: Array<{ type: string }> = []
  const dec = new TextDecoder()
  const reader = stream.getReader()

  const { promise: deadline, reject: rejectDeadline } = Promise.withResolvers<never>()
  const timer = setTimeout(
    () => rejectDeadline(new Error(`${timeoutMs}ms 내에 이벤트 ${count}개를 받지 못함`)),
    timeoutMs,
  )

  try {
    await Promise.race([
      (async () => {
        let buf = ""
        while (events.length < count) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let nl = buf.indexOf("\n\n")
          while (nl >= 0) {
            const line = buf.slice(0, nl)
            buf = buf.slice(nl + 2)
            if (line.startsWith("data: ")) {
              const ev = JSON.parse(line.slice(6)) as { type: string }
              if (ev.type !== "ping") events.push(ev)
            }
            nl = buf.indexOf("\n\n")
          }
        }
      })(),
      deadline,
    ])
  } finally {
    clearTimeout(timer)
    // releaseLock() — 스트림을 취소하지 않고 reader lock 만 해제한다.
    // 어서션 경로에서는 이벤트가 도착해 루프가 종료된 뒤 여기에 오므로 pending read 가 없다.
    reader.releaseLock()
  }

  return events
}

function runWatch<A>(effect: Effect.Effect<A, unknown, WatchService>) {
  return Effect.runPromise(effect.pipe(Effect.provide(WatchServiceLive)))
}

// setup-phase 이벤트 drain — debounce(300ms) + check-ignore subprocess + macOS fsevents
// 초기화까지 700ms 로 수렴을 기다린다. collectEvents 로 drain 하면 pending read 가 남아
// releaseLock() 이 WHATWG 스펙에 따라 TypeError 를 던지므로 Bun.sleep 을 사용한다.
// ts-no-test-timers 규칙의 integration-test 예외에 해당한다 — FS 이벤트와
// 프로덕션 debounce setTimeout 은 모두 실시간이므로 fake timer 로 제어할 수 없다.
const drainSetupEvents = () => Bun.sleep(700)

// ── 테스트 ────────────────────────────────────────────────────────────────────

describe("watch: linked worktree commit → refs 이벤트", () => {
  let mainDir: string
  let linkedDir: string

  beforeEach(async () => {
    mainDir = await makeRepo("-main")
    // worktree add 는 최소 1개의 커밋이 필요하다
    await makeCommit(mainDir, "init")
    // worktree add 가 경로를 직접 생성하므로 미리 만들면 안 됨 — realpath 는 생성 후에 한다
    const wtPath = join(tmpdir(), `soopgil-watch-linked-${Date.now()}`)
    await gitCmd(mainDir, ["worktree", "add", "-b", "feat", wtPath])
    linkedDir = await realpath(wtPath)
  })

  afterEach(async () => {
    await rm(mainDir, { recursive: true, force: true })
    await rm(linkedDir, { recursive: true, force: true })
  })

  it("linked worktree 에서 커밋하면 refs 이벤트가 온다", async () => {
    const stream = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(linkedDir)
        return yield* svc.subscribe(linkedDir)
      }),
    )

    // git worktree add 가 체크아웃한 파일들로 인한 setup-phase 이벤트를 가라앉힌다
    await drainSetupEvents()

    // --allow-empty 커밋 — 파일을 쓰지 않으므로 workdir 이벤트 없이 refs 만 변경된다
    await gitCmd(linkedDir, ["commit", "--allow-empty", "-m", "linked-commit"])

    const events = await collectEvents(stream, 1, 6000)
    await stream.cancel()

    expect(events[0]?.type).toBe("refs")
  })
})

describe("watch: gitignore 필터링", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo("-ignore")
    await makeCommit(dir, "init")
    await writeFile(join(dir, ".gitignore"), "dist/\nnode_modules/\n*.log\n")
    await gitCmd(dir, ["add", ".gitignore"])
    await gitCmd(dir, ["commit", "-m", "add gitignore"])
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("ignored 파일만 변경되면 workdir 이벤트가 오지 않는다", async () => {
    const stream = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(dir)
        return yield* svc.subscribe(dir)
      }),
    )

    await drainSetupEvents()

    await mkdir(join(dir, "dist"), { recursive: true })
    await writeFile(join(dir, "dist/bundle.js"), "// ignored")
    await writeFile(join(dir, "app.log"), "log line")

    // debounce(300ms) + check-ignore subprocess 완료 후 이벤트가 없는지 확인
    const events = await collectEvents(stream, 1, 800).catch(() => [])
    await stream.cancel()

    expect(events.filter((e) => e.type === "workdir")).toHaveLength(0)
  })

  it("non-ignored 파일을 작성하면 workdir 이벤트가 온다", async () => {
    const stream = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(dir)
        return yield* svc.subscribe(dir)
      }),
    )

    await drainSetupEvents()

    await writeFile(join(dir, "new-feature.ts"), "export const x = 1")

    const events = await collectEvents(stream, 1, 5000)
    await stream.cancel()

    expect(events[0]?.type).toBe("workdir")
  })

  it("untracked non-ignored 파일도 workdir 이벤트가 온다", async () => {
    const stream = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(dir)
        return yield* svc.subscribe(dir)
      }),
    )

    await drainSetupEvents()

    await writeFile(join(dir, "untracked.txt"), "hello")

    const events = await collectEvents(stream, 1, 5000)
    await stream.cancel()

    expect(events[0]?.type).toBe("workdir")
  })
})

describe("watch: lifecycle — 마지막 구독자가 떠나면 watcher 가 닫힌다", () => {
  let dir: string

  beforeEach(async () => {
    dir = await makeRepo("-life")
    await makeCommit(dir, "init")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("구독 후 watchedRootsCount 가 1 증가하고 취소 후 감소한다", async () => {
    const before = watchedRootsCount()

    const stream = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(dir)
        return yield* svc.subscribe(dir)
      }),
    )

    expect(watchedRootsCount()).toBe(before + 1)

    // teardown 은 cancel 시 동기적으로 발생한다
    await stream.cancel()
    expect(watchedRootsCount()).toBe(before)
  })

  it("두 구독자 중 하나가 떠나도 watcher 는 유지된다", async () => {
    const before = watchedRootsCount()

    const [stream1, stream2] = await runWatch(
      Effect.gen(function* () {
        const svc = yield* WatchService
        yield* svc.watchRoot(dir)
        const s1 = yield* svc.subscribe(dir)
        const s2 = yield* svc.subscribe(dir)
        return [s1, s2] as const
      }),
    )

    expect(watchedRootsCount()).toBe(before + 1)

    await stream1.cancel()
    expect(watchedRootsCount()).toBe(before + 1) // 두 번째 구독자가 아직 있음

    await stream2.cancel()
    expect(watchedRootsCount()).toBe(before) // 모두 떠나면 해제
  })
})
