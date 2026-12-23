import { afterEach, describe, expect, it } from "bun:test"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const OPENER = join(import.meta.dir, "../integrations/tern/bin/soopgil-tern-open")
const PAGE = "http://127.0.0.1:4321/?t=tok&root=%2Frepo"

let dir = ""

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const OPENED = `echo '{"ok":{"block":42,"url":"x"}}'`

// 가짜 tern·open·xdg-open 을 PATH 앞에 둔다 — 각자 받은 인자를 log 에 한 줄씩 남긴다
async function setup(ternBody = OPENED): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), "soopgil-opener-"))
  const log = join(dir, "log")
  const fake = (name: string, body: string) =>
    writeFile(
      join(dir, name),
      `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> '${log}'\n${body}\n`,
    ).then(() => chmod(join(dir, name), 0o755))
  await fake("tern", ternBody)
  await fake("open", "")
  await fake("xdg-open", "")
}

async function run(
  url: string,
  env: Record<string, string>,
): Promise<{ code: number; calls: string[] }> {
  const proc = Bun.spawn(["sh", OPENER, url], {
    env: { PATH: `${dir}:/usr/bin:/bin`, ...env },
    stdout: "ignore",
    stderr: "ignore",
  })
  const code = await proc.exited
  const log = await readFile(join(dir, "log"), "utf-8").catch(() => "")
  return { code, calls: log.trimEnd().split("\n").filter(Boolean) }
}

// macOS 는 open, 그 밖은 xdg-open 이 OS opener 다
const osOpen = (url: string) => `${process.platform === "darwin" ? "open" : "xdg-open"} ${url}`

describe("soopgil-tern-open", () => {
  it("Tern pane 안의 http URL 은 그 pane 자리(over)에 공용 store 로 열고 release 한다", async () => {
    await setup()
    expect(await run(PAGE, { TERN_PANE: "777" })).toEqual({
      code: 0,
      calls: [
        `tern browser {"op":"open","owner":777,"url":"${PAGE}","how":"over","profile":null}`,
        `tern browser {"op":"release","block":42}`,
      ],
    })
  })

  it("Tern 밖에서는 OS opener 로 연다", async () => {
    await setup()
    expect(await run(PAGE, {})).toEqual({ code: 0, calls: [osOpen(PAGE)] })
  })

  it("editor URL 처럼 http 가 아니면 Tern pane 안이어도 OS opener 로 넘긴다", async () => {
    await setup()
    const editor = "vscode://file//repo/a.ts:3:1"
    expect(await run(editor, { TERN_PANE: "777" })).toEqual({ code: 0, calls: [osOpen(editor)] })
  })

  it("tern browser open 이 실패하면 OS opener 로 물러난다", async () => {
    await setup("exit 1")
    const { code, calls } = await run(PAGE, { TERN_PANE: "777" })
    expect(code).toBe(0)
    expect(calls.at(-1)).toBe(osOpen(PAGE))
  })

  it("열었지만 release 가 실패하면 OS opener 로 다시 열지 않고 실패로 끝낸다", async () => {
    await setup(`case "$2" in *release*) exit 1 ;; esac\n${OPENED}`)
    const { code, calls } = await run(PAGE, { TERN_PANE: "777" })
    expect(code).toBe(1)
    expect(calls).not.toContain(osOpen(PAGE))
  })
})
