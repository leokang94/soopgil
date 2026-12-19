// release workflow 가 leokang94/homebrew-tap 의 Formula/soopgil.rb 를 이 스크립트 출력으로 덮어쓴다.
// formula 의 원본을 soopgil repo 에 두어 release 산출물 이름과 formula 가 어긋나지 않게 한다.
// 사용: bun scripts/formula.ts <version> <checksums.txt>

const [version, checksumsPath] = process.argv.slice(2)
if (!version || !checksumsPath) {
  console.error("사용: bun scripts/formula.ts <version> <checksums.txt>")
  process.exit(1)
}

// checksums.txt 는 `shasum -a 256` 출력 형식(`<sha256>  <file>`)이다
const sums = new Map(
  (await Bun.file(checksumsPath).text())
    .trim()
    .split("\n")
    .map((line) => {
      const [sha, file] = line.split(/\s+/)
      return [file, sha] as const
    }),
)

function asset(target: string): string {
  const file = `soopgil-v${version}-${target}.tar.gz`
  const sha = sums.get(file)
  if (!sha) throw new Error(`${checksumsPath} 에 ${file} 가 없습니다`)
  return `      url "https://github.com/leokang94/soopgil/releases/download/v${version}/${file}"
      sha256 "${sha}"`
}

process.stdout.write(`# release workflow 가 생성한다 (leokang94/soopgil scripts/formula.ts). 직접 고치지 말 것.
class Soopgil < Formula
  desc "Local, browser-based git graph + changes viewer with review-to-agent"
  homepage "https://github.com/leokang94/soopgil"
  version "${version}"
  license "MIT"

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
`)

export {}
