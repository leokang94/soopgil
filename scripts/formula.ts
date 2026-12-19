// release workflow 가 leokang94/homebrew-tap 의 Formula/soopgil.rb 를 이 스크립트 출력으로 덮어쓴다.
// formula 의 원본을 soopgil repo 에 두어 release 산출물 이름과 formula 가 어긋나지 않게 한다.
// 사용: bun scripts/formula.ts <version> <checksums.txt>

export const TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"] as const
export type Target = (typeof TARGETS)[number]

// Homebrew 는 macOS 에서 같은 arch 이면서 현재 OS 이하인 tag 의 bottle 도 고른다(find_older_compatible_tag).
// Bun 바이너리의 LC_BUILD_VERSION minos 가 13.0 이라 ventura 하나로 13 이후 모든 macOS 를 덮는다.
// Linux 는 tag 가 정확히 일치해야 한다.
export const BOTTLE_TAGS: Record<Target, string> = {
  "darwin-arm64": "arm64_ventura",
  "darwin-x64": "ventura",
  "linux-arm64": "arm64_linux",
  "linux-x64": "x86_64_linux",
}

export const tarballName = (version: string, target: Target) =>
  `soopgil-v${version}-${target}.tar.gz`

// GitHub Packages 가 아닌 root_url 에서 Homebrew 가 받는 이름(Bottle::Filename#url_encode)이다.
// `--` 구분자는 GitHub Packages 전용이라 여기서는 dash 하나다.
export const bottleName = (version: string, target: Target) =>
  `soopgil-${version}.${BOTTLE_TAGS[target]}.bottle.tar.gz`

const releaseUrl = (version: string) =>
  `https://github.com/leokang94/soopgil/releases/download/v${version}`

/** `shasum -a 256` 출력(`<sha256>  <file>`)을 파일명 → sha 로 읽는다. */
export function parseChecksums(text: string): Map<string, string> {
  return new Map(
    text
      .trim()
      .split("\n")
      .map((line) => {
        const [sha, file] = line.split(/\s+/)
        return [file!, sha!] as const
      }),
  )
}

/**
 * checksums 에 bottle 이 있으면 bottle 블록을 넣는다. workflow 는 bottle 안에 넣을 `.brew/soopgil.rb` 를
 * 만들 때 tarball checksums 만으로 한 번(bottle 블록 없는 formula), bottle 을 만든 뒤 한 번 더 부른다.
 */
export function formula(version: string, sums: Map<string, string>): string {
  const sha = (file: string) => {
    const value = sums.get(file)
    if (!value) throw new Error(`checksums 에 ${file} 가 없습니다`)
    return value
  }
  const asset = (target: Target) => {
    const file = tarballName(version, target)
    return `      url "${releaseUrl(version)}/${file}"
      sha256 "${sha(file)}"`
  }
  // bottle 이 하나라도 있으면 전부 있어야 한다 — 일부만 있으면 그 platform 만 source build 로 떨어진다
  const bottled = TARGETS.some((target) => sums.has(bottleName(version, target)))
  // brew style(FormulaAudit/BottleDigestIndentation)은 digest 열을 맞추라고 한다
  const tagWidth = Math.max(...TARGETS.map((target) => BOTTLE_TAGS[target].length))
  const digest = (target: Target) =>
    `    sha256 cellar: :any_skip_relocation, ${`${BOTTLE_TAGS[target]}:`.padEnd(tagWidth + 1)} "${sha(bottleName(version, target))}"`
  const bottle = bottled
    ? `
  # tarball 의 바이너리를 bin/ 에 넣기만 한 bottle 이다. bottle 을 pour 하면 source build 전 검사
  # (Xcode 버전 등)를 건너뛰고, any_skip_relocation 이라 pour 가 바이너리(와 그 서명)를 고치지 않는다.
  bottle do
    root_url "${releaseUrl(version)}"
${TARGETS.map(digest).join("\n")}
  end
`
    : ""

  return `# release workflow 가 생성한다 (leokang94/soopgil scripts/formula.ts). 직접 고치지 말 것.
class Soopgil < Formula
  desc "Local, browser-based git graph + changes viewer with review-to-agent"
  homepage "https://github.com/leokang94/soopgil"
  version "${version}"
  license "MIT"
${bottle}
  on_macos do
    on_arm do
${asset("darwin-arm64")}
    end
    on_intel do
${asset("darwin-x64")}
    end
  end

  on_linux do
    on_arm do
${asset("linux-arm64")}
    end
    on_intel do
${asset("linux-x64")}
    end
  end

  def install
    bin.install "soopgil"
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/soopgil --version").strip
  end
end
`
}

if (import.meta.main) {
  const [version, checksumsPath] = process.argv.slice(2)
  if (!version || !checksumsPath) {
    console.error("사용: bun scripts/formula.ts <version> <checksums.txt>")
    process.exit(1)
  }
  process.stdout.write(formula(version, parseChecksums(await Bun.file(checksumsPath).text())))
}
