// `soopgil update` — GitHub Release 의 최신 version 과 비교하고, brew 로 설치된 경우 그대로 brew 로 올린다.
// 실행 중인 옛 서버는 여기서 건드리지 않는다: 다음 `soopgil` 실행이 /health version 불일치로 교체한다.

import { realpath } from "node:fs/promises"
import { VERSION } from "../shared/version.ts"

const REPO = "leokang94/soopgil"
const FORMULA = "leokang94/tap/soopgil"
// 테스트가 가짜 GitHub API 를 가리키게 하는 seam
const RELEASES_API =
  process.env.SOOPGIL_RELEASES_API ?? `https://api.github.com/repos/${REPO}/releases/latest`

export type InstallKind = "brew" | "binary" | "source"

/** x.y.z 숫자 비교. a 가 크면 양수 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/**
 * 어떻게 설치됐는지 — compile 된 바이너리는 Bun.main 이 내장 파일시스템(/$bunfs/) 경로다.
 * brew 는 bin/ 의 symlink 를 따라가면 Cellar/soopgil/<version>/ 아래에 있다.
 */
export function installKind(main: string, binaryPath: string): InstallKind {
  if (!main.startsWith("/$bunfs/")) return "source"
  return binaryPath.includes("/Cellar/soopgil/") ? "brew" : "binary"
}

async function latestVersion(): Promise<string> {
  const res = await fetch(RELEASES_API, {
    headers: { accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok)
    throw new Error(`최신 release 를 확인하지 못했습니다 (${res.status} ${RELEASES_API})`)
  const body = (await res.json()) as { tag_name: string }
  return body.tag_name.replace(/^v/, "")
}

/** 종료 코드를 돌려준다 */
export async function runUpdate(): Promise<number> {
  const latest = await latestVersion()
  if (compareVersions(latest, VERSION) <= 0) {
    console.log(`soopgil ${VERSION} 은 최신입니다`)
    return 0
  }
  console.log(`soopgil ${VERSION} → ${latest}`)
  const kind = installKind(Bun.main, await realpath(process.execPath))
  if (kind === "source") {
    console.log("소스에서 실행 중입니다 — git pull 후 bun run build 하세요")
    return 1
  }
  if (kind === "binary") {
    console.log(
      `brew 밖에서 설치된 바이너리입니다 — https://github.com/${REPO}/releases/latest 에서 받으세요`,
    )
    return 1
  }
  // brew upgrade 는 tap 을 하루 단위로만 자동 갱신하므로 방금 나온 release 를 보려면 먼저 update 한다
  for (const cmd of [
    ["brew", "update", "--quiet"],
    ["brew", "upgrade", FORMULA],
  ]) {
    const proc = Bun.spawn(cmd, { stdin: "inherit", stdout: "inherit", stderr: "inherit" })
    const code = await proc.exited
    if (code !== 0) return code
  }
  console.log("실행 중인 soopgil 서버는 다음 실행 때 새 version 으로 바뀝니다")
  return 0
}
