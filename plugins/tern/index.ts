// tern 플러그인 — Tern 터미널 멀티플렉서에서 돌고 있는 coding agent 를 review 대상으로 내놓고
// `tern send <pane> paste` + `tern send <pane> keys enter` 로 보낸다.
// core 는 Tern 을 모른다: config 의 "plugins" 에 "tern" 이 있을 때만 켜진다.
import { Effect } from "effect"
import { type Plugin, ReviewSendError, type ReviewTarget } from "../../src/plugins/index.ts"

export interface RunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

// 명령 실행을 주입받아 테스트가 실제 tern 없이 돌게 한다
export type Runner = (argv: readonly string[]) => Promise<RunResult>

export const spawnRunner: Runner = async (argv) => {
  const proc = Bun.spawn([...argv], { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode: await proc.exited, stdout, stderr }
}

interface TernAgent {
  readonly pane: number
  readonly session: number
  readonly cwd?: string
  readonly program?: string
  readonly title?: string
  readonly state?: string
  readonly alive?: boolean
  readonly exited?: unknown
  readonly model?: string | null
  readonly omp_session_file?: string | null
  readonly tab?: number
}

interface TernSession {
  readonly id: number
  readonly name: string
}

interface TernLsResult {
  readonly sessions?: TernSession[]
}

const PREFIX = "tern:"

// `tern ls --json` 결과에서 session id → name 매핑을 만든다
function sessionNames(json: string): Map<number, string> {
  const data = JSON.parse(json) as TernLsResult
  const map = new Map<number, string>()
  for (const s of data.sessions ?? []) map.set(s.id, s.name)
  return map
}

// `tern agents --json` 중 alive 이고 coding agent (model 또는 omp_session_file 있음) 인 block 만 대상으로 내놓는다.
// `tern new tab -- nvim` 같은 평범한 명령 block 은 model·omp_session_file 이 모두 null 이므로 제외한다.
// herdr 와 달리 tern 은 pane(block id) 을 식별자로 쓴다.
export function agentTargets(agentsJson: string, lsJson: string): ReviewTarget[] {
  const agents = JSON.parse(agentsJson) as TernAgent[]
  const names = sessionNames(lsJson)
  return agents
    .filter((a) => a.alive && !a.exited && (a.model != null || a.omp_session_file != null))
    .map((a) => ({
      id: `${PREFIX}${a.pane}`,
      label: `${a.program ?? "agent"} · ${a.title ?? String(a.pane)}`,
      detail: `${a.cwd ?? ""} (${a.state ?? "?"})`,
      group: names.get(a.session) ?? `session ${a.session}`,
    }))
}

export function makeTernPlugin(run: Runner = spawnRunner): Plugin {
  // tern 이 없거나 창이 열려 있지 않아 실패해도 target 목록 전체가 깨지면 안 된다 — 같은 오류를 계속 찍지 않게 한 번만 경고한다
  let warned = false
  const warn = (why: string) => {
    if (!warned) console.error(`tern 플러그인: tern agents 실패 — ${why}`)
    warned = true
  }

  return {
    name: "tern",
    reviewTargets: {
      targets: () =>
        Effect.promise(async () => {
          try {
            const [agents, ls] = await Promise.all([
              run(["tern", "agents", "--json"]),
              run(["tern", "ls", "--json"]),
            ])
            if (agents.exitCode !== 0) {
              warn(agents.stderr.trim() || `exit ${agents.exitCode}`)
              return []
            }
            // tern ls 실패 시 session 이름 없이 계속 진행한다 — session id 로 fallback
            const lsOut = ls.exitCode === 0 ? ls.stdout : '{"sessions":[]}'
            return agentTargets(agents.stdout, lsOut)
          } catch (e) {
            warn(String(e))
            return []
          }
        }),
      send: (targetId, message) => {
        if (!targetId.startsWith(PREFIX)) {
          return Effect.fail(new ReviewSendError(targetId, "tern 대상이 아닙니다"))
        }
        const pane = targetId.slice(PREFIX.length)
        // paste 는 bracketed paste 로 여러 줄 텍스트를 한 번에 composer 에 붙여 넣고,
        // keys enter 로 제출한다 — 두 단계를 순서대로 실행해야 한다
        return Effect.tryPromise({
          try: () => run(["tern", "send", pane, "paste", message]),
          catch: (e) => new ReviewSendError(targetId, String(e)),
        }).pipe(
          Effect.flatMap((r) =>
            r.exitCode !== 0
              ? Effect.fail(
                  new ReviewSendError(
                    targetId,
                    r.stderr.trim() || `tern send paste exit ${r.exitCode}`,
                  ),
                )
              : Effect.tryPromise({
                  try: () => run(["tern", "send", pane, "keys", "enter"]),
                  catch: (e) => new ReviewSendError(targetId, String(e)),
                }),
          ),
          Effect.flatMap((r) =>
            r.exitCode === 0
              ? Effect.void
              : Effect.fail(
                  new ReviewSendError(
                    targetId,
                    r.stderr.trim() || `tern send keys exit ${r.exitCode}`,
                  ),
                ),
          ),
        )
      },
    },
  }
}

export default makeTernPlugin()
