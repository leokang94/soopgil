// herdr 플러그인 — herdr 터미널에서 돌고 있는 coding agent 를 review 대상으로 내놓고 `hc send` 로 보낸다.
// core 는 herdr 를 모른다: config 의 "plugins" 에 "herdr" 가 있을 때만 켜진다.
import { Effect } from "effect"
import { type Plugin, ReviewSendError, type ReviewTarget } from "../../src/plugins/index.ts"

export interface RunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

// 명령 실행을 주입받아 테스트가 실제 hc 없이 돌게 한다
export type Runner = (argv: readonly string[]) => Promise<RunResult>

export const spawnRunner: Runner = async (argv) => {
  const proc = Bun.spawn([...argv], { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode: await proc.exited, stdout, stderr }
}

interface Terminal {
  readonly address: string
  readonly agent?: string
  readonly cwd?: string
  readonly state?: string
  readonly status?: string
  readonly where?: string
}

const PREFIX = "herdr:"

// `hc ls --json` 중 agent 가 돌고 있는 live 터미널만
export function agentTargets(json: string): ReviewTarget[] {
  const data = JSON.parse(json) as { terminals?: Terminal[] }
  return (data.terminals ?? [])
    .filter((t) => t.state === "live" && t.agent)
    .map((t) => ({
      id: `${PREFIX}${t.address}`,
      label: `${t.agent} · ${t.where ?? t.address}`,
      detail: `${t.cwd ?? ""} (${t.status ?? "?"})`,
      group: "herdr",
    }))
}

export function makeHerdrPlugin(run: Runner = spawnRunner): Plugin {
  // hc 가 없거나 서버가 죽어 있어도 target 목록 전체가 실패하면 안 된다 — 같은 이유를 매번 찍지 않게 한 번만 알린다
  let warned = false
  const warn = (why: string) => {
    if (!warned) console.error(`herdr 플러그인: hc ls 실패 — ${why}`)
    warned = true
  }

  return {
    name: "herdr",
    reviewTargets: {
      targets: () =>
        Effect.promise(async () => {
          try {
            const r = await run(["hc", "ls", "--json"])
            if (r.exitCode !== 0) {
              warn(r.stderr.trim() || `exit ${r.exitCode}`)
              return []
            }
            return agentTargets(r.stdout)
          } catch (e) {
            warn(String(e))
            return []
          }
        }),
      send: (targetId, message) => {
        if (!targetId.startsWith(PREFIX)) {
          return Effect.fail(new ReviewSendError(targetId, "herdr 대상이 아닙니다"))
        }
        const address = targetId.slice(PREFIX.length)
        return Effect.tryPromise({
          // --force: agent 가 다른 일을 하는 중이어도 review 는 입력창에 붙여 넣는다 (my-git-changes 와 동일)
          try: () => run(["hc", "send", "--force", address, message]),
          catch: (e) => new ReviewSendError(targetId, String(e)),
        }).pipe(
          Effect.flatMap((r) =>
            r.exitCode === 0
              ? Effect.void
              : Effect.fail(
                  new ReviewSendError(targetId, r.stderr.trim() || `hc send exit ${r.exitCode}`),
                ),
          ),
        )
      },
    },
  }
}

export default makeHerdrPlugin()
