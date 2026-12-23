#!/usr/bin/env bun
// soopgil CLI — 서버를 재사용하거나 시작하고 브라우저를 열어 git 그래프를 표시한다

import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { Schema } from "effect"
import { startServer } from "../server/index.ts"
import { pickMainBranch, resolveBranchRef } from "../shared/resolve.ts"
import { ServerStateSchema } from "../shared/schemas.ts"
import { VERSION } from "../shared/version.ts"
import { runUpdate } from "./update.ts"

// ── 상태 파일 ────────────────────────────────────────────────────────────────

function stateFilePath(): string {
  const xdg = process.env.XDG_STATE_HOME
  const base = xdg || join(homedir(), ".local", "state")
  return join(base, "soopgil", "server.json")
}

const decodeServerState = Schema.decodeUnknownSync(ServerStateSchema)

async function readState(): Promise<Schema.Schema.Type<typeof ServerStateSchema> | null> {
  try {
    const text = await readFile(stateFilePath(), "utf-8")
    return decodeServerState(JSON.parse(text))
  } catch {
    return null
  }
}

async function writeState(state: Schema.Schema.Type<typeof ServerStateSchema>): Promise<void> {
  const path = stateFilePath()
  await mkdir(join(path, ".."), { recursive: true })
  await writeFile(path, JSON.stringify(state), "utf-8")
}

// ── 서버 헬스 체크 ────────────────────────────────────────────────────────────

// 살아 있으면 그 서버의 version 을 돌려준다. version 을 싣기 전의 옛 서버는 ""(항상 불일치)다.
async function probeServer(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(2000),
    })
    if (!res.ok) return null
    const body = (await res.json()) as { version?: string }
    return body.version ?? ""
  } catch {
    return null
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// ── git 루트 해결 ─────────────────────────────────────────────────────────────

async function resolveGitRoot(path: string): Promise<string> {
  const proc = Bun.spawn(["git", "rev-parse", "--show-toplevel"], {
    cwd: path,
    stdout: "pipe",
    stderr: "ignore",
  })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  if (proc.exitCode !== 0) throw new Error(`${path} 는 git 저장소가 아닙니다`)
  return out.trimEnd()
}

// ── URL 열기 ────────────────────────────────────────────────────────────────

async function openUrl(url: string, opener: readonly string[]): Promise<void> {
  const [cmd, ...args] = opener
  if (!cmd) return
  const proc = Bun.spawn([cmd, ...args, url], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  })
  proc.unref()
}

// ── CLI 파싱 ─────────────────────────────────────────────────────────────────

interface CliOptions {
  // 내부 플래그: CLI가 자신을 서버 모드로 재실행할 때 사용
  serverOnly: boolean
  serverOnlyPort: number
  serverOnlyToken: string
  version: boolean
  noOpen: boolean
  port: number
  // 서브커맨드
  subcommand?: "show" | "diff" | "status" | "update"
  subArg?: string
  // 대상 경로 (기본: cwd)
  path: string
  // review target ID — URL 의 target= 파라미터로 전달된다
  target?: string
}

function parseArgs(argv: string[]): CliOptions {
  const args = argv.slice(2) // bun + script 제거
  const opts: CliOptions = {
    serverOnly: false,
    serverOnlyPort: 0,
    serverOnlyToken: "",
    version: false,
    noOpen: false,
    port: 0,
    path: process.cwd(),
  }

  let i = 0
  while (i < args.length) {
    const arg = args[i]
    if (arg === "--_server") {
      opts.serverOnly = true
    } else if (arg === "--_port" && args[i + 1]) {
      opts.serverOnlyPort = Number(args[++i])
    } else if (arg === "--_token" && args[i + 1]) {
      opts.serverOnlyToken = args[++i] ?? ""
    } else if (arg === "--version" || arg === "-v") {
      opts.version = true
    } else if (arg === "--no-open") {
      opts.noOpen = true
    } else if (arg === "--port" && args[i + 1]) {
      opts.port = Number(args[++i])
    } else if (arg === "--target" && args[i + 1]) {
      opts.target = args[++i]
    } else if (arg?.startsWith("-")) {
      // 모르는 flag 는 무시한다
    } else if (opts.subcommand === undefined && arg === "show" && args[i + 1]) {
      // 서브커맨드는 한 번만 정한다 — 그 뒤 `status`·`update` 같은 이름은 디렉터리 경로다
      opts.subcommand = "show"
      opts.subArg = args[++i]
    } else if (opts.subcommand === undefined && arg === "diff") {
      opts.subcommand = "diff"
      // 다음 인자가 ".." 을 포함하면 범위 인자로 소비한다; 아니면 소비하지 않는다 (경로 등)
      if (args[i + 1]?.includes("..")) opts.subArg = args[++i]
    } else if (opts.subcommand === undefined && arg === "status") {
      opts.subcommand = "status"
    } else if (opts.subcommand === undefined && arg === "update") {
      opts.subcommand = "update"
    } else {
      opts.path = resolve(arg ?? process.cwd())
    }
    i++
  }

  return opts
}

// ── 서버 모드 (분리된 자식 프로세스) ─────────────────────────────────────────

async function runServerMode(port: number, token: string): Promise<void> {
  const { stop } = await startServer({ port, token })

  // 상태 파일 기록 — CLI가 서버를 찾을 수 있도록
  await writeState({ pid: process.pid, port, token })

  // SIGTERM/SIGINT 처리
  process.on("SIGTERM", () => {
    stop()
    process.exit(0)
  })
  process.on("SIGINT", () => {
    stop()
    process.exit(0)
  })

  // 프로세스를 살려둔다
  await new Promise<never>(() => {})
}

// ── 서버 획득 (재사용 또는 신규 시작) ────────────────────────────────────────

async function acquireServer(): Promise<{ port: number; token: string }> {
  const existing = await readState()
  if (existing) {
    const running = await probeServer(existing.port)
    if (running === VERSION) return { port: existing.port, token: existing.token }
    // brew upgrade 등으로 바이너리가 바뀌어도 옛 서버는 계속 살아 있다 — 내리고 새로 띄워야
    // 새 바이너리의 UI·API 가 쓰인다. 종료를 기다리지 않으면 옛 서버가 state 를 덮어쓸 수 있다.
    if (running !== null) {
      process.kill(existing.pid, "SIGTERM")
      while (isProcessAlive(existing.pid)) await Bun.sleep(50)
    }
  }

  // 새 토큰과 포트를 생성해서 서버를 분리된 프로세스로 시작한다
  const token = crypto.randomUUID()
  const port = await findFreePort()

  // 자신을 --_server 모드로 재실행 (분리된 프로세스)
  const binary = process.execPath // bun 또는 컴파일된 바이너리
  const script = process.argv[1] ?? ""
  const child = Bun.spawn(
    [binary, script, "--_server", "--_port", String(port), "--_token", token],
    { detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
  )
  child.unref()

  // 서버가 준비될 때까지 대기 (최대 10초)
  for (let attempt = 0; attempt < 50; attempt++) {
    await Bun.sleep(200)
    if ((await probeServer(port)) !== null) return { port, token }
  }

  throw new Error("서버가 시작되지 않았습니다")
}

async function findFreePort(): Promise<number> {
  // 포트 0으로 임시 서버를 열어 사용 가능한 포트를 얻는다
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const p = srv.port ?? 0
  srv.stop(true)
  if (p === 0) throw new Error("빈 포트를 얻지 못했습니다")
  return p
}

// ── 메인 범위 해결 (diff --no-range 용) ─────────────────────────────────────

async function resolveMainRef(gitRoot: string): Promise<string> {
  // snapshot.ts 와 동일한 로직: for-each-ref + symbolic-ref 로 로컬/리모트 세트를 만들어 pickMainBranch 호출
  const refsProc = Bun.spawn(
    ["git", "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"],
    { cwd: gitRoot, stdout: "pipe", stderr: "ignore" },
  )
  // --short 는 같은 이름의 local branch 가 있으면 `remotes/origin/…` 처럼 모양이 바뀐다 — 전체 ref 를 읽는다
  const headProc = Bun.spawn(["git", "symbolic-ref", "-q", "refs/remotes/origin/HEAD"], {
    cwd: gitRoot,
    stdout: "pipe",
    stderr: "ignore",
  })
  const [refsText, headText] = await Promise.all([
    new Response(refsProc.stdout).text(),
    new Response(headProc.stdout).text(),
  ])
  await Promise.all([refsProc.exited, headProc.exited])

  const local = new Set<string>()
  const origin = new Set<string>()
  for (const line of refsText.split("\n")) {
    const ref = line.trim()
    if (ref.startsWith("refs/heads/")) local.add(ref.slice("refs/heads/".length))
    else if (ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD")
      origin.add(ref.slice("refs/remotes/origin/".length))
  }

  // 출력은 "refs/remotes/origin/main" — graph(snapshot.ts)처럼 접두사를 떼면 브랜치명이 된다
  const full = headText.trim()
  const ORIGIN = "refs/remotes/origin/"
  const originHeadTarget = full.startsWith(ORIGIN) ? full.slice(ORIGIN.length) : undefined

  const mainName = pickMainBranch(local, origin, originHeadTarget)
  const ref = resolveBranchRef(mainName, {
    localBranchExists: (n) => local.has(n),
    originBranchExists: (n) => origin.has(n),
  })
  if (!ref)
    throw new Error(
      `메인 브랜치를 찾을 수 없습니다. main 또는 master 브랜치가 없거나 origin 이 설정되지 않았습니다.`,
    )
  return ref
}

// ── 쿼리 파라미터 조립 ────────────────────────────────────────────────────────

function buildUrl(port: number, token: string, root: string, opts: CliOptions): string {
  const params = new URLSearchParams({ t: token, root })
  if (opts.subcommand === "show" && opts.subArg) {
    params.set("view", "show")
    params.set("rev", opts.subArg)
  }
  if (opts.subcommand === "diff" && opts.subArg) {
    params.set("view", "diff")
    params.set("range", opts.subArg)
  }
  if (opts.subcommand === "status") params.set("view", "status")
  if (opts.target) params.set("target", opts.target)
  return `http://127.0.0.1:${port}/?${params}`
}

// ── 메인 ─────────────────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv)

  if (opts.version) {
    console.log(VERSION)
    return
  }

  if (opts.subcommand === "update") {
    process.exitCode = await runUpdate()
    return
  }

  // 서버 모드 — CLI가 자신을 분리된 프로세스로 재실행할 때
  if (opts.serverOnly) {
    await runServerMode(opts.serverOnlyPort, opts.serverOnlyToken)
    return
  }

  const root = await resolveGitRoot(opts.path)

  // diff 에 범위가 없으면 메인 브랜치를 git 에서 직접 해결한다
  if (opts.subcommand === "diff" && !opts.subArg) {
    const mainRef = await resolveMainRef(root)
    opts.subArg = `${mainRef}...HEAD`
  }

  const { port, token } = await acquireServer()
  const url = buildUrl(port, token, root, opts)

  if (opts.noOpen) {
    console.log(url)
    return
  }

  // 설정에서 opener를 읽는다
  let opener: readonly string[] = process.platform === "darwin" ? ["open"] : ["xdg-open"]
  try {
    const cfgPath = join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "soopgil",
      "config.json",
    )
    const cfg = JSON.parse(await readFile(cfgPath, "utf-8"))
    if (Array.isArray(cfg?.open) && cfg.open.length > 0) opener = cfg.open
  } catch {
    // 설정 파일 없으면 기본값 사용
  }

  await openUrl(url, opener)
  console.log(url)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
