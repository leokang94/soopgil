import { describe, expect, it } from "bun:test"
import { bottleName, formula, parseChecksums, TARGETS, tarballName } from "../scripts/formula.ts"

const VERSION = "1.2.3"

function sums(withBottles: boolean): Map<string, string> {
  const files = TARGETS.flatMap((t) =>
    withBottles ? [tarballName(VERSION, t), bottleName(VERSION, t)] : [tarballName(VERSION, t)],
  )
  return parseChecksums(
    files.map((file, i) => `${String(i).padStart(64, "0")}  ${file}`).join("\n"),
  )
}

describe("formula", () => {
  it("bottle 이 없으면 bottle 블록 없이 tarball url 만 둔다", () => {
    const rb = formula(VERSION, sums(false))
    expect(rb).not.toContain("bottle do")
    expect(rb).toContain(
      `url "https://github.com/leokang94/soopgil/releases/download/v${VERSION}/soopgil-v${VERSION}-darwin-arm64.tar.gz"`,
    )
  })

  it("bottle 이 있으면 Homebrew 가 받는 파일명과 tag 로 bottle 블록을 만든다", () => {
    const s = sums(true)
    const rb = formula(VERSION, s)
    expect(rb).toContain(
      `root_url "https://github.com/leokang94/soopgil/releases/download/v${VERSION}"`,
    )
    // Homebrew 는 non-GitHub-Packages root_url 에서 `<root_url>/<name>-<version>.<tag>.bottle.tar.gz` 를 받는다
    for (const [target, tag] of [
      ["darwin-arm64", "arm64_ventura"],
      ["darwin-x64", "ventura"],
      ["linux-arm64", "arm64_linux"],
      ["linux-x64", "x86_64_linux"],
    ] as const) {
      const file = `soopgil-${VERSION}.${tag}.bottle.tar.gz`
      expect(bottleName(VERSION, target)).toBe(file)
      expect(rb).toMatch(
        new RegExp(`sha256 cellar: :any_skip_relocation, ${tag}: +"${s.get(file)}"`),
      )
    }
    // source build fallback 용 tarball url 은 그대로 남는다
    expect(rb).toContain(`soopgil-v${VERSION}-linux-x64.tar.gz`)
  })

  it("bottle 이 일부만 있으면 실패한다", () => {
    const s = sums(true)
    s.delete(bottleName(VERSION, "linux-arm64"))
    expect(() => formula(VERSION, s)).toThrow(bottleName(VERSION, "linux-arm64"))
  })
})
