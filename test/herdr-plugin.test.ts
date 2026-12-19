import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { makeHerdrPlugin, type Runner, type RunResult } from "../plugins/herdr/index.ts"

const LS = JSON.stringify({
  hidden_finished: 1,
  terminals: [
    { address: "t5", agent: "omp", cwd: "/p/a", state: "live", status: "idle", where: "a / 1" },
    { address: "t6", agent: "", cwd: "/p/b", state: "live", status: "idle", where: "shell" },
    { address: "t7", agent: "claude", cwd: "/p/c", state: "finished", status: "done", where: "c" },
  ],
})

// 호출 argv 를 기록하는 가짜 runner
function fake(results: Record<string, RunResult | Error>): Runner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (argv: readonly string[]) => {
    calls.push([...argv])
    const r = results[argv[1] ?? ""]
    if (r instanceof Error) throw r
    return r ?? { exitCode: 0, stdout: "", stderr: "" }
  }) as Runner & { calls: string[][] }
  run.calls = calls
  return run
}

describe("herdr 플러그인", () => {
  it("live 이면서 agent 가 있는 터미널만 대상으로 낸다", async () => {
    const plugin = makeHerdrPlugin(fake({ ls: { exitCode: 0, stdout: LS, stderr: "" } }))
    const targets = await Effect.runPromise(plugin.reviewTargets!.targets())
    expect(targets).toEqual([
      { id: "herdr:t5", label: "omp · a / 1", detail: "/p/a (idle)", group: "herdr" },
    ])
  })

  it("hc 가 없거나 실패하면 대상 없음 (목록 전체를 깨지 않는다)", async () => {
    const missing = makeHerdrPlugin(fake({ ls: new Error("ENOENT") }))
    expect(await Effect.runPromise(missing.reviewTargets!.targets())).toEqual([])
    const down = makeHerdrPlugin(fake({ ls: { exitCode: 1, stdout: "", stderr: "no server" } }))
    expect(await Effect.runPromise(down.reviewTargets!.targets())).toEqual([])
  })

  it("send 는 hc send --force <address> <message>, 실패는 stderr 를 담은 ReviewSendError", async () => {
    const ok = fake({})
    await Effect.runPromise(makeHerdrPlugin(ok).reviewTargets!.send("herdr:t5", "[review] x"))
    expect(ok.calls).toEqual([["hc", "send", "--force", "t5", "[review] x"]])

    const bad = fake({ send: { exitCode: 2, stdout: "", stderr: "unknown terminal" } })
    const err = await Effect.runPromise(
      Effect.flip(makeHerdrPlugin(bad).reviewTargets!.send("herdr:t9", "m")),
    )
    expect(err.targetId).toBe("herdr:t9")
    expect(err.reason).toBe("unknown terminal")
  })
})
