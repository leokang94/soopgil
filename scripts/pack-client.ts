// Vite 빌드 결과물을 static-files.ts 로 패킹한다.
// `import x from "..." with { type: "file" }` 패턴을 생성해
// bun build --compile 이 파일을 바이너리에 내장하도록 한다.

import { readdir } from "node:fs/promises"
import { join, relative } from "node:path"

const clientDir = join(import.meta.dir, "../dist/client")
const outputPath = join(import.meta.dir, "../src/server/static-files.ts")

async function collectFiles(dir: string, base: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const result: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(full, base)))
    } else {
      result.push(relative(base, full))
    }
  }
  return result
}

async function main() {
  let files: string[]
  try {
    files = await collectFiles(clientDir, clientDir)
  } catch {
    console.error("dist/client/ 가 없습니다. 먼저 vite build 를 실행하세요.")
    process.exit(1)
  }

  const lines: string[] = [
    "// 자동 생성 — scripts/pack-client.ts 가 vite build 후 생성함. 수동 편집 금지.",
    '// `with { type: "file" }` 임포트로 bun build --compile 시 에셋이 바이너리에 내장된다.',
    "",
  ]

  // 각 파일을 고유한 변수명(_f0, _f1, ...)으로 임포트한다
  for (let i = 0; i < files.length; i++) {
    const f = (files[i] ?? "").replace(/\\/g, "/")
    // src/server/static-files.ts → dist/client/ 의 상대 경로
    const relPath = `../../dist/client/${f}`
    lines.push(`import _f${i} from ${JSON.stringify(relPath)} with { type: "file" }`)
  }

  lines.push("")
  lines.push("export const staticFiles = new Map<string, string>([")
  for (let i = 0; i < files.length; i++) {
    const key = (files[i] ?? "").replace(/\\/g, "/")
    lines.push(`  [${JSON.stringify(key)}, _f${i}],`)
  }
  lines.push("])")
  lines.push("")

  await Bun.write(outputPath, lines.join("\n"))
  console.log(`static-files.ts 생성 완료 (${files.length}개 파일)`)
}

// 커밋되는 static-files.ts 는 빈 placeholder 여야 한다 — 생성본이 커밋되면 dist/ 가 없는
// clean checkout(CI 포함)에서 tsc·bun test 가 import 를 해석하지 못해 깨진다.
// 그래서 build 는 compile 직후 `--reset` 으로 placeholder 를 되돌린다.
const PLACEHOLDER = `// 자동 생성 — scripts/pack-client.ts 가 build 중에만 채우고 끝나면 이 placeholder 로 되돌린다.
// 비어 있으면 서버는 dist/client/ 를 디스크에서 읽는다.

export const staticFiles = new Map<string, string>()
`

if (process.argv.includes("--reset")) await Bun.write(outputPath, PLACEHOLDER)
else await main()
