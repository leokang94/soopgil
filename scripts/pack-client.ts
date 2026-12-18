// Vite 빌드 결과물을 TypeScript 모듈로 패킹한다
// bun build --compile 시 Bun이 new URL() 참조 파일을 바이너리에 내장하므로
// 이 모듈을 임포트하는 것만으로 클라이언트 에셋이 바이너리에 포함된다

import { readdir } from "node:fs/promises"
import { join, relative } from "node:path"

const clientDir = join(import.meta.dir, "../dist/client")
const outputPath = join(import.meta.dir, "../src/server/_static.ts")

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

  // 각 파일을 Uint8Array 리터럴로 직렬화하면 너무 커지므로
  // new URL(path, import.meta.url) 패턴을 사용한다.
  // Bun --compile 은 이 패턴을 감지해서 파일을 바이너리에 내장한다.
  const lines: string[] = [
    "// 자동 생성 — scripts/pack-client.ts 가 vite build 후 생성함. 수동 편집 금지.",
    "",
    "// 클라이언트 에셋 맵 — Bun --compile 시 new URL() 참조로 바이너리에 내장된다",
    "export const staticFiles = new Map<string, Bun.BunFile>([",
  ]

  for (const f of files) {
    // 경로 구분자를 / 로 통일 (Windows 호환)
    const key = f.replace(/\\/g, "/")
    // 상대 경로: src/server/_static.ts → dist/client/
    const relPath = `../../dist/client/${key}`
    lines.push(
      `  [${JSON.stringify(key)}, Bun.file(new URL(${JSON.stringify(relPath)}, import.meta.url))],`,
    )
  }

  lines.push("])")
  lines.push("")

  await Bun.write(outputPath, lines.join("\n"))
  console.log(`_static.ts 생성 완료 (${files.length}개 파일)`)
}

await main()
