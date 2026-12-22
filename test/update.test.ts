import { afterEach, describe, expect, it } from "bun:test"
import { join } from "node:path"
import { brewPrefixOf, compareVersions, installKind } from "../src/cli/update.ts"
import { VERSION } from "../src/shared/version.ts"

const CLI = join(import.meta.dir, "../src/cli/index.ts")

let api: Bun.Server<undefined> | undefined
afterEach(() => api?.stop(true))

// 가짜 GitHub releases/latest — 실제 네트워크 없이 version 비교 경로를 돈다
async function runUpdate(latestTag: string) {
  api = Bun.serve({ port: 0, fetch: () => Response.json({ tag_name: latestTag }) })
  const proc = Bun.spawn(["bun", CLI, "update"], {
    env: { ...process.env, SOOPGIL_RELEASES_API: `http://127.0.0.1:${api.port}/latest` },
    stdout: "pipe",
    stderr: "pipe",
  })
  const out = await new Response(proc.stdout).text()
  return { code: await proc.exited, out: out.trim() }
}

describe("update", () => {
  it("version 은 자리별 숫자로 비교한다 (문자열 비교면 0.1.10 < 0.1.9 가 된다)", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0)
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0)
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0)
  })

  it("brew Cellar 아래의 compile 바이너리만 brew 설치로 본다", () => {
    expect(
      installKind("/$bunfs/root/soopgil", "/opt/homebrew/Cellar/soopgil/0.1.2/bin/soopgil"),
    ).toBe("brew")
    expect(installKind("/$bunfs/root/soopgil", "/usr/local/bin/soopgil")).toBe("binary")
    expect(installKind("/repo/src/cli/index.ts", "/opt/homebrew/bin/bun")).toBe("source")
  })

  it("brew 명령은 이 바이너리를 설치한 Homebrew prefix 에서 찾는다", () => {
    expect(brewPrefixOf("/opt/homebrew/Cellar/soopgil/0.1.2/bin/soopgil")).toBe("/opt/homebrew")
    expect(brewPrefixOf("/home/linuxbrew/.linuxbrew/Cellar/soopgil/0.1.2/bin/soopgil")).toBe(
      "/home/linuxbrew/.linuxbrew",
    )
  })

  it("최신 release 가 지금 version 이면 아무것도 설치하지 않고 0 으로 끝난다", async () => {
    const r = await runUpdate(`v${VERSION}`)
    expect(r.code).toBe(0)
    expect(r.out).toBe(`soopgil ${VERSION} 은 최신입니다`)
  })

  it("새 release 가 있어도 소스 실행이면 brew 를 부르지 않고 안내한 뒤 1 로 끝난다", async () => {
    const r = await runUpdate("v999.0.0")
    expect(r.code).toBe(1)
    expect(r.out).toContain(`soopgil ${VERSION} → 999.0.0`)
    expect(r.out).toContain("소스에서 실행 중입니다")
  })
})
