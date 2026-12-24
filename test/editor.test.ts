import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startServer } from "../src/server/index.ts"
import { editorArgv } from "../src/shared/editor.ts"

const TOKEN = "editor-test"

describe("editorArgv", () => {
  const loc = { path: "/Users/me/my repo/src/a.ts", line: 12, col: 3 }

  it("URL 템플릿은 opener 로 넘기고, 경로의 공백만 인코딩하고 / 는 둔다", () => {
    expect(editorArgv("vscode://file/{path}:{line}:{col}", ["open"], loc)).toEqual([
      "open",
      "vscode://file//Users/me/my%20repo/src/a.ts:12:3",
    ])
  })

  it("명령 템플릿은 인자마다 자리표시자만 채우고 경로를 인코딩하지 않는다", () => {
    expect(editorArgv(["code", "-g", "{path}:{line}:{col}"], ["open"], loc)).toEqual([
      "code",
      "-g",
      "/Users/me/my repo/src/a.ts:12:3",
    ])
  })
})

// 설정 파일·repo 를 임시 디렉터리에 두고 실제 서버 route 를 친다
describe("settings · open routes", () => {
  let dir = ""
  let repo = ""
  let base = ""
  let stop = () => {}
  let prevXdg: string | undefined
  const api = (path: string, init?: RequestInit) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { Cookie: `soopgil_token=${TOKEN}`, ...init?.headers },
    })

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "sg-editor-"))
    repo = join(dir, "repo")
    await Bun.write(join(repo, "src", "a.ts"), "x\n")
    prevXdg = process.env.XDG_CONFIG_HOME
    process.env.XDG_CONFIG_HOME = join(dir, "config")
    const srv = await startServer({ port: 0, token: TOKEN })
    base = `http://127.0.0.1:${srv.port}`
    stop = srv.stop
  })
  afterAll(async () => {
    stop()
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = prevXdg
    await rm(dir, { recursive: true, force: true })
  })

  it("저장은 모르는 키를 남기고, dotfiles 의 symlink 를 깨지 않고 원본 파일에 쓴다", async () => {
    const real = join(dir, "dotfiles-config.json")
    await writeFile(real, JSON.stringify({ plugins: ["herdr"], custom: 1 }))
    await Bun.write(join(dir, "config", "soopgil", ".keep"), "")
    await symlink(real, join(dir, "config", "soopgil", "config.json"))

    const got = await (await api("/api/config")).json()
    expect(got.path).toBe(join(dir, "config", "soopgil", "config.json"))
    expect(got.settings.editor).toBe("vscode://file/{path}:{line}:{col}")

    const marker = join(dir, "opened.txt")
    const next = {
      ...got.settings,
      // 실제 editor 대신 받은 인자를 파일에 남기는 명령
      editor: ["sh", "-c", `printf '%s' "$0" > '${marker}'`, "{path}:{line}"],
    }
    const res = await api("/api/config", { method: "PUT", body: JSON.stringify(next) })
    expect(res.status).toBe(200)
    const saved = JSON.parse(await readFile(real, "utf-8"))
    expect(saved.custom).toBe(1)
    expect(saved.plugins).toEqual(["herdr"])
    expect(saved.editor[0]).toBe("sh")

    // 저장한 editor 가 서버 재시작 없이 바로 쓰인다
    const open = await api("/api/open", {
      method: "POST",
      body: JSON.stringify({ root: repo, path: "src/a.ts", line: 7 }),
    })
    expect(open.status).toBe(200)
    // route 는 editor 를 떼어 내 띄우고 바로 답하므로 기다릴 신호가 없다 — 결과 파일이 생길 때까지 짧게 본다
    for (let i = 0; i < 50 && !(await Bun.file(marker).exists()); i++) await Bun.sleep(20)
    expect(await readFile(marker, "utf-8")).toBe(`${join(repo, "src", "a.ts")}:7`)
  })

  it("보낸 키만 저장하고, 동시에 온 저장끼리 서로의 키를 지우지 않는다", async () => {
    const real = join(dir, "dotfiles-config.json")
    const before = JSON.parse(await readFile(real, "utf-8"))
    const put = (body: unknown) => api("/api/config", { method: "PUT", body: JSON.stringify(body) })
    const [a, b] = await Promise.all([put({ appearance: "dark" }), put({ theme: "dracula" })])
    expect([a.status, b.status]).toEqual([200, 200])
    const saved = JSON.parse(await readFile(real, "utf-8"))
    expect(saved).toEqual({ ...before, appearance: "dark", theme: "dracula" })
  })

  it("repo 밖 경로와 작업 트리에 없는 파일은 열지 않는다", async () => {
    const outside = await api("/api/open", {
      method: "POST",
      body: JSON.stringify({ root: repo, path: "../dotfiles-config.json", line: 1 }),
    })
    expect(outside.status).toBe(400)
    const missing = await api("/api/open", {
      method: "POST",
      body: JSON.stringify({ root: repo, path: "src/gone.ts", line: 1 }),
    })
    expect(missing.status).toBe(404)
  })

  it("형식이 틀린 설정은 저장하지 않는다", async () => {
    const res = await api("/api/config", {
      method: "PUT",
      body: JSON.stringify({ plugins: [], open: ["open"], files: "grid", editor: "x" }),
    })
    expect(res.status).toBe(400)
  })
})
