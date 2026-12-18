import { Context, Data, Effect, Layer } from "effect"

// 읽기 전용 git 명령 — 인덱스 갱신·잠금 없이 실행
const READ_FLAGS = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "diff.autoRefreshIndex=false",
]

export class GitError extends Data.TaggedError("GitError")<{
  readonly command: string
  readonly stderr: string
  readonly exitCode: number
}> {}

export interface GitRunResult {
  readonly stdout: string
  readonly exitCode: number
}

// Git 서비스 — 모든 git 명령 실행의 단일 진입점
class GitService extends Context.Service<
  GitService,
  {
    // 읽기 전용 git 명령 (--no-optional-locks 등 포함)
    readonly run: (cwd: string, args: string[]) => Effect.Effect<string, GitError>
    // 쓰기 허용 git 명령 (fetch, push 등)
    readonly write: (cwd: string, args: string[]) => Effect.Effect<string, GitError>
    // 종료 코드 무시 — 에러를 반환하지 않고 exitCode 포함 결과 반환
    readonly runRaw: (cwd: string, args: string[]) => Effect.Effect<GitRunResult>
  }
>()("soopgil/Git") {}

export { GitService }

// 실제 Bun.spawn 기반 구현
export const GitServiceLive = Layer.effect(
  GitService,
  Effect.sync(() => {
    async function spawn(
      cwd: string,
      args: string[],
    ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
      const proc = Bun.spawn(["git", ...args], {
        cwd,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ])
      await proc.exited
      return { stdout, stderr, exitCode: proc.exitCode ?? 1 }
    }

    const run = (cwd: string, args: string[]) =>
      Effect.tryPromise({
        try: async () => {
          const r = await spawn(cwd, [...READ_FLAGS, ...args])
          if (r.exitCode !== 0) {
            throw new GitError({
              command: `git ${args.join(" ")}`,
              stderr: r.stderr,
              exitCode: r.exitCode,
            })
          }
          return r.stdout
        },
        catch: (e) =>
          e instanceof GitError
            ? e
            : new GitError({
                command: `git ${args.join(" ")}`,
                stderr: String(e),
                exitCode: 1,
              }),
      })

    const write = (cwd: string, args: string[]) =>
      Effect.tryPromise({
        try: async () => {
          const r = await spawn(cwd, args)
          if (r.exitCode !== 0) {
            throw new GitError({
              command: `git ${args.join(" ")}`,
              stderr: r.stderr,
              exitCode: r.exitCode,
            })
          }
          return r.stdout
        },
        catch: (e) =>
          e instanceof GitError
            ? e
            : new GitError({
                command: `git ${args.join(" ")}`,
                stderr: String(e),
                exitCode: 1,
              }),
      })

    const runRaw = (cwd: string, args: string[]) =>
      Effect.promise(async () => {
        const r = await spawn(cwd, [...READ_FLAGS, ...args])
        return { stdout: r.stdout, exitCode: r.exitCode }
      })

    return { run, write, runRaw }
  }),
)
