import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { makeTernPlugin, type Runner, type RunResult } from "../plugins/tern/index.ts"

const AGENTS = JSON.stringify([
  {
    pane: 10,
    session: 1,
    cwd: "/p/a",
    program: "omp",
    title: "task / feat",
    state: "idle",
    alive: true,
    exited: null,
    model: "claude-sonnet-4-5",
    omp_session_file: null,
  },
  {
    pane: 11,
    session: 1,
    cwd: "/p/b",
    program: "omp",
    title: "another",
    state: "working",
    alive: true,
    exited: null,
    model: "claude-sonnet-4-5",
    omp_session_file: null,
  },
  {
    pane: 12,
    session: 2,
    cwd: "/p/c",
    program: "claude",
    title: "review",
    state: "exited",
    alive: false,
    exited: { code: 0 },
    model: null,
    omp_session_file: null,
  },
  {
    pane: 13,
    session: 1,
    cwd: "/p/d",
    program: "nvim",
    title: "nvim",
    state: "idle",
    alive: true,
    exited: null,
    model: null,
    omp_session_file: null,
  },
])

const LS = JSON.stringify({
  sessions: [
    { id: 1, name: "main-session" },
    { id: 2, name: "old-session" },
  ],
  detached: [],
})

// 호출 argv 를 기록하는 가짜 runner.
// tern 명령은 argv[1] 로 구분하되, "send" 는 argv[3](paste|keys)로 추가 구분한다 —
// 같은 "send" argv[1] 아래 두 단계(paste, keys enter)가 있어서 argv[1] 만으로는 응답을 선택할 수 없다
function fake(results: Record<string, RunResult | Error>): Runner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (argv: readonly string[]) => {
    calls.push([...argv])
    const key = argv[1] === "send" ? (argv[3] ?? "send") : (argv[1] ?? "")
    const r = results[key]
    if (r instanceof Error) throw r
    return r ?? { exitCode: 0, stdout: "", stderr: "" }
  }) as Runner & { calls: string[][] }
  run.calls = calls
  return run
}

describe("tern 플러그인", () => {
  it("alive 이고 coding agent (model 또는 omp_session_file) 인 block 만 대상으로 내놓고 session 이름을 group 으로 쓴다", async () => {
    const runner = fake({
      agents: { exitCode: 0, stdout: AGENTS, stderr: "" },
      ls: { exitCode: 0, stdout: LS, stderr: "" },
    })
    const plugin = makeTernPlugin(runner)
    const targets = await Effect.runPromise(plugin.reviewTargets!.targets())
    expect(targets).toEqual([
      { id: "tern:10", label: "omp · task / feat", detail: "/p/a (idle)", group: "main-session" },
      { id: "tern:11", label: "omp · another", detail: "/p/b (working)", group: "main-session" },
    ])
  })

  it("model·omp_session_file 이 모두 null 인 block (nvim 등 평범한 명령) 은 대상에서 제외한다", async () => {
    const nvimOnly = JSON.stringify([
      {
        pane: 20,
        session: 1,
        program: "nvim",
        title: "nvim",
        state: "idle",
        alive: true,
        exited: null,
        model: null,
        omp_session_file: null,
      },
    ])
    const runner = fake({
      agents: { exitCode: 0, stdout: nvimOnly, stderr: "" },
      ls: { exitCode: 0, stdout: LS, stderr: "" },
    })
    const targets = await Effect.runPromise(makeTernPlugin(runner).reviewTargets!.targets())
    expect(targets).toEqual([])
  })

  it("tern 이 없거나 창이 없어 실패하면 대상 없음 (목록 전체를 깨지 않는다)", async () => {
    const missing = makeTernPlugin(fake({ agents: new Error("ENOENT") }))
    expect(await Effect.runPromise(missing.reviewTargets!.targets())).toEqual([])

    const noWindow = makeTernPlugin(
      fake({
        agents: { exitCode: 1, stdout: "", stderr: "no tern window" },
        ls: { exitCode: 1, stdout: "", stderr: "" },
      }),
    )
    expect(await Effect.runPromise(noWindow.reviewTargets!.targets())).toEqual([])
  })

  it("tern ls 실패 시 session id 로 fallback 해 target 목록은 여전히 반환된다", async () => {
    const runner = fake({
      agents: { exitCode: 0, stdout: AGENTS, stderr: "" },
      ls: { exitCode: 1, stdout: "", stderr: "no window" },
    })
    const targets = await Effect.runPromise(makeTernPlugin(runner).reviewTargets!.targets())
    // session 이름 없이 "session N" 으로 대체된다
    expect(targets[0]?.group).toBe("session 1")
  })

  it("send 는 tern send <pane> paste <msg> 후 tern send <pane> keys enter 순서로 호출한다", async () => {
    const runner = fake({})
    await Effect.runPromise(makeTernPlugin(runner).reviewTargets!.send("tern:10", "[review] hello"))
    expect(runner.calls).toEqual([
      ["tern", "send", "10", "paste", "[review] hello"],
      ["tern", "send", "10", "keys", "enter"],
    ])
  })

  it("paste 실패 시 stderr 를 담은 ReviewSendError 로 fail 하고 keys 는 호출하지 않는다", async () => {
    const runner = fake({ paste: { exitCode: 1, stdout: "", stderr: "unknown block" } })
    const err = await Effect.runPromise(
      Effect.flip(makeTernPlugin(runner).reviewTargets!.send("tern:99", "m")),
    )
    expect(err.targetId).toBe("tern:99")
    expect(err.reason).toBe("unknown block")
    // keys enter 는 paste 가 성공해야 호출된다
    expect(runner.calls.length).toBe(1)
  })

  it("prefix 가 tern: 이 아니면 즉시 ReviewSendError 로 fail 한다", async () => {
    const runner = fake({})
    const err = await Effect.runPromise(
      Effect.flip(makeTernPlugin(runner).reviewTargets!.send("herdr:t5", "m")),
    )
    expect(err.targetId).toBe("herdr:t5")
    expect(runner.calls.length).toBe(0)
  })
})
