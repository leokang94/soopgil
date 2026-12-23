import { afterEach, describe, expect, it } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { VERSION } from "../src/shared/version.ts"

const CLI = join(import.meta.dir, "../src/cli/index.ts")
const REPO = join(import.meta.dir, "..")

let stateHome = ""

afterEach(async () => {
  // CLI 가 띄운 분리 서버는 테스트 프로세스와 무관하게 살아남으므로 state 의 pid 로 내린다
  const state = await readFile(join(stateHome, "soopgil", "server.json"), "utf-8").catch(() => "")
  if (state) process.kill(JSON.parse(state).pid, "SIGTERM")
  await rm(stateHome, { recursive: true, force: true })
})

async function runCli(...args: string[]): Promise<string> {
  const proc = Bun.spawn(["bun", CLI, ...args], {
    env: { ...process.env, XDG_STATE_HOME: stateHome },
    stdout: "pipe",
    stderr: "inherit",
  })
  const out = await new Response(proc.stdout).text()
  expect(await proc.exited).toBe(0)
  return out.trim()
}

async function health(port: string): Promise<unknown> {
  return (await fetch(`http://127.0.0.1:${port}/health`)).json()
}

describe("cli", () => {
  it("--version 은 package.json 의 version 을 출력한다", async () => {
    stateHome = await mkdtemp(join(tmpdir(), "soopgil-state-"))
    expect(await runCli("--version")).toBe(VERSION)
  })

  it("version 이 다른 옛 서버는 내리고 새로 띄우며, 같은 version 은 재사용한다", async () => {
    stateHome = await mkdtemp(join(tmpdir(), "soopgil-state-"))
    // version 을 싣기 전 바이너리의 서버 — /health 가 { ok: true } 만 준다
    const old = Bun.spawn(
      [
        "bun",
        "-e",
        "const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ ok: true }) }); console.log(s.port)",
      ],
      { stdout: "pipe" },
    )
    const reader = old.stdout.getReader()
    const oldPort = new TextDecoder().decode((await reader.read()).value).trim()
    reader.releaseLock()
    await Bun.write(
      join(stateHome, "soopgil", "server.json"),
      JSON.stringify({ pid: old.pid, port: Number(oldPort), token: "old" }),
    )

    const first = new URL(await runCli(REPO, "--no-open"))
    await old.exited
    expect(old.signalCode).toBe("SIGTERM")
    expect(first.port).not.toBe(oldPort)
    expect(first.searchParams.get("t")).not.toBe("old")
    expect(await health(first.port)).toEqual({ ok: true, version: VERSION })

    const second = new URL(await runCli(REPO, "--no-open"))
    expect(second.port).toBe(first.port)
    expect(second.searchParams.get("t")).toBe(first.searchParams.get("t"))
  }, 20000)

  it("--target <id> 는 URL 에 target= 쿼리 파라미터를 추가한다", async () => {
    stateHome = await mkdtemp(join(tmpdir(), "soopgil-state-"))
    const url = new URL(await runCli(REPO, "--no-open", "--target", "tern:5"))
    expect(url.searchParams.get("target")).toBe("tern:5")
  }, 20000)

  it("diff 에 범위 없이 호출하면 main...HEAD 를 기본 범위로 쓴다", async () => {
    stateHome = await mkdtemp(join(tmpdir(), "soopgil-state-"))
    const repo = await mkdtemp(join(tmpdir(), "soopgil-git-"))
    try {
      // main 브랜치가 있는 임시 저장소 생성
      const git = (...a: string[]) =>
        Bun.spawn(["git", ...a], {
          cwd: repo,
          stdout: "ignore",
          stderr: "ignore",
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
          },
        }).exited
      await git("init", "-b", "main")
      await writeFile(join(repo, "README"), "hi")
      await git("add", ".")
      await git("commit", "-m", "init")

      const url = new URL(await runCli(repo, "--no-open", "diff"))
      expect(url.searchParams.get("view")).toBe("diff")
      expect(url.searchParams.get("range")).toBe("main...HEAD")
    } finally {
      await rm(repo, { recursive: true, force: true })
    }
  }, 30000)

  it("diff <a>..<b> 는 주어진 범위를 그대로 쓴다", async () => {
    stateHome = await mkdtemp(join(tmpdir(), "soopgil-state-"))
    const url = new URL(await runCli(REPO, "--no-open", "diff", "a..b"))
    expect(url.searchParams.get("view")).toBe("diff")
    expect(url.searchParams.get("range")).toBe("a..b")
  }, 20000)
})
