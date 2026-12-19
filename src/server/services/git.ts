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

export interface CappedOutput {
  readonly text: string
  readonly truncated: boolean
  readonly exitCode: number
  readonly stderr: string
}

export interface CapOptions {
  readonly maxBytes: number
  readonly maxLines: number
}

// Git 서비스 — 모든 git 명령 실행의 단일 진입점
class GitService extends Context.Service<
  GitService,
  {
    // 읽기 전용 git 명령 (--no-optional-locks 등 포함)
    readonly run: (cwd: string, args: string[]) => Effect.Effect<string, GitError>
    // 쓰기 허용 git 명령 — stdin 은 `git apply -` 처럼 입력이 필요한 명령용
    readonly write: (cwd: string, args: string[], stdin?: string) => Effect.Effect<string, GitError>
    // 종료 코드 무시 — 에러를 반환하지 않고 exitCode 포함 결과 반환
    readonly runRaw: (cwd: string, args: string[]) => Effect.Effect<GitRunResult>
    // 읽기 전용, 출력이 상한을 넘으면 거기서 끊는다 — 거대한 diff 를 메모리에 다 올리지 않기 위해
    readonly runCapped: (
      cwd: string,
      args: string[],
      cap: CapOptions,
    ) => Effect.Effect<CappedOutput>
    // 읽기 전용, 바이트 그대로 (blob·이미지)
    readonly runBytes: (
      cwd: string,
      args: string[],
    ) => Effect.Effect<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly exitCode: number }>
  }
>()("soopgil/Git") {}

export { GitService }

function gitError(args: string[], stderr: string, exitCode: number): GitError {
  return new GitError({ command: `git ${args.join(" ")}`, stderr, exitCode })
}

// 실제 Bun.spawn 기반 구현
export const GitServiceLive = Layer.effect(
  GitService,
  Effect.sync(() => {
    async function spawn(
      cwd: string,
      args: string[],
      stdin?: string,
    ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
      const proc = Bun.spawn(["git", ...args], {
        cwd,
        stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ])
      const exitCode = await proc.exited
      return { stdout, stderr, exitCode }
    }

    const checked = (cwd: string, args: string[], fullArgs: string[], stdin?: string) =>
      Effect.tryPromise({
        try: async () => {
          const r = await spawn(cwd, fullArgs, stdin)
          if (r.exitCode !== 0) throw gitError(args, r.stderr, r.exitCode)
          return r.stdout
        },
        catch: (e) => (e instanceof GitError ? e : gitError(args, String(e), 1)),
      })

    const run = (cwd: string, args: string[]) => checked(cwd, args, [...READ_FLAGS, ...args])

    const write = (cwd: string, args: string[], stdin?: string) => checked(cwd, args, args, stdin)

    const runRaw = (cwd: string, args: string[]) =>
      Effect.promise(async () => {
        const r = await spawn(cwd, [...READ_FLAGS, ...args])
        return { stdout: r.stdout, exitCode: r.exitCode }
      })

    const runCapped = (cwd: string, args: string[], cap: CapOptions) =>
      Effect.promise(async (): Promise<CappedOutput> => {
        const proc = Bun.spawn(["git", ...READ_FLAGS, ...args], {
          cwd,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        })
        const stderrText = new Response(proc.stderr).text()
        const decoder = new TextDecoder()
        const kept: string[] = []
        let bytes = 0
        let lines = 0
        let pending = ""
        let truncated = false
        // 줄 단위로만 자른다 — 중간이 잘린 줄은 diff 파서가 잘못 읽는다
        outer: for await (const chunk of proc.stdout) {
          pending += decoder.decode(chunk, { stream: true })
          let nl = pending.indexOf("\n")
          while (nl >= 0) {
            const line = pending.slice(0, nl + 1)
            pending = pending.slice(nl + 1)
            const size = Buffer.byteLength(line)
            if (bytes + size > cap.maxBytes || lines + 1 > cap.maxLines) {
              truncated = true
              break outer
            }
            kept.push(line)
            bytes += size
            lines++
            nl = pending.indexOf("\n")
          }
        }
        if (truncated) proc.kill()
        else if (pending) kept.push(pending)
        const exitCode = await proc.exited
        return { text: kept.join(""), truncated, exitCode, stderr: await stderrText }
      })

    const runBytes = (cwd: string, args: string[]) =>
      Effect.promise(async () => {
        const proc = Bun.spawn(["git", ...READ_FLAGS, ...args], {
          cwd,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "ignore",
        })
        const bytes = new Uint8Array(await new Response(proc.stdout).arrayBuffer())
        return { bytes, exitCode: await proc.exited }
      })

    return { run, write, runRaw, runCapped, runBytes }
  }),
)
