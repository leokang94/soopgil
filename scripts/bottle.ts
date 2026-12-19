// release workflow 가 platform 별 Homebrew bottle 을 만든다. bottle 은 Cellar 에 그대로 풀리는 tarball 이라
// `soopgil/<version>/` 아래에 keg 의 모양(bin/, .brew/<name>.rb)을 그대로 담는다.
// INSTALL_RECEIPT.json 은 넣지 않는다 — 없으면 pour 가 빈 receipt 에서 시작해 직접 써 넣는다.
// 사용: bun scripts/bottle.ts <version> <build-dir> <out-dir> <formula.rb>
//   <build-dir>/<target>/soopgil 이 각 platform 바이너리, <formula.rb> 는 bottle 블록 없는 formula 다.

import { chmod, copyFile, mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { $ } from "bun"
import { bottleName, TARGETS } from "./formula.ts"

const [version, buildDir, outDir, formulaPath] = process.argv.slice(2)
if (!version || !buildDir || !outDir || !formulaPath) {
  console.error("사용: bun scripts/bottle.ts <version> <build-dir> <out-dir> <formula.rb>")
  process.exit(1)
}

for (const target of TARGETS) {
  const stage = await mkdtemp(join(tmpdir(), "soopgil-bottle-"))
  const keg = join(stage, "soopgil", version)
  await mkdir(join(keg, "bin"), { recursive: true })
  await mkdir(join(keg, ".brew"), { recursive: true })
  // Homebrew 는 local bottle 설치(`brew install ./x.bottle.tar.gz`) 때 이 파일로 formula 를 복원한다
  await copyFile(formulaPath, join(keg, ".brew", "soopgil.rb"))
  const bin = join(keg, "bin", "soopgil")
  await copyFile(join(buildDir, target, "soopgil"), bin)
  await chmod(bin, 0o755)
  // Homebrew 는 tar 목록의 첫 항목에서 이름/version 을 읽으므로 `soopgil/` 이 맨 앞에 와야 한다.
  // macOS bsdtar 는 xattr 을 `._*` AppleDouble 항목으로 먼저 넣으므로 COPYFILE_DISABLE 로 막는다.
  await $`tar -czf ${resolve(outDir, bottleName(version, target))} -C ${stage} soopgil`.env({
    ...process.env,
    COPYFILE_DISABLE: "1",
  })
  await rm(stage, { recursive: true, force: true })
}
