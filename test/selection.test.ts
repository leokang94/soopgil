import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  isAll,
  isFocus,
  parseSelectionFile,
  SELECTION_PATH,
  serializeSelection,
  viewLabel,
} from "../src/shared/selection.ts"

describe("selection: isFocus / isAll / viewLabel", () => {
  it("null과 빈 배열은 Focus", () => {
    expect(isFocus(null)).toBe(true)
    expect(isFocus(undefined)).toBe(true)
    expect(isFocus([])).toBe(true)
  })

  it("[@main, @current] 순열은 Focus", () => {
    expect(isFocus(["@main", "@current"])).toBe(true)
    expect(isFocus(["@current", "@main"])).toBe(true)
  })

  it("그 외는 Focus가 아님", () => {
    expect(isFocus(["@main"])).toBe(false)
    expect(isFocus(["@all"])).toBe(false)
    expect(isFocus(["main", "feature"])).toBe(false)
  })

  it("[@all]만 isAll", () => {
    expect(isAll(["@all"])).toBe(true)
    expect(isAll(["@all", "@main"])).toBe(false)
    expect(isAll([])).toBe(false)
    expect(isAll(null)).toBe(false)
  })

  it("viewLabel: Focus / All / N branches", () => {
    expect(viewLabel([])).toBe("Focus")
    expect(viewLabel(["@main", "@current"])).toBe("Focus")
    expect(viewLabel(["@all"])).toBe("All")
    expect(viewLabel(["main", "feature"])).toBe("2 branches")
  })
})

describe("selection: parseSelectionFile", () => {
  it("정상 파싱", () => {
    const result = parseSelectionFile(
      JSON.stringify({ branches: ["main", "feat"], previous: ["@all"] }),
    )
    expect(result?.branches).toEqual(["main", "feat"])
    expect(result?.previous).toEqual(["@all"])
  })

  it("빈 branches → null 반환 (gg 호환: 빈 배열은 Focus와 동일)", () => {
    expect(parseSelectionFile(JSON.stringify({ branches: [] }))).toBeNull()
  })

  it("gg가 작성한 파일 파싱 — previous 없는 경우", () => {
    // gg의 json.Marshal은 omitempty로 previous를 생략한다
    const ggOutput = `{"branches":["@main","@current"]}`
    const result = parseSelectionFile(ggOutput)
    expect(result?.branches).toEqual(["@main", "@current"])
    expect(result?.previous).toBeUndefined()
  })

  it("gg가 작성한 파일 파싱 — previous 있는 경우", () => {
    const ggOutput = `{"branches":["@all"],"previous":["main","develop"]}`
    const result = parseSelectionFile(ggOutput)
    expect(result?.branches).toEqual(["@all"])
    expect(result?.previous).toEqual(["main", "develop"])
  })

  it("잘못된 JSON → null", () => {
    expect(parseSelectionFile("not json")).toBeNull()
    expect(parseSelectionFile("{}")).toBeNull()
  })
})

describe("selection: serializeSelection 왕복 (round-trip)", () => {
  it("branches + previous 왕복", () => {
    const json = serializeSelection(["main", "feat"], ["@all"])
    if (!json) throw new Error("json이 null이면 안 됩니다")
    const back = parseSelectionFile(json)
    expect(back?.branches).toEqual(["main", "feat"])
    expect(back?.previous).toEqual(["@all"])
  })

  it("빈 배열 → null (파일 삭제 시그널)", () => {
    expect(serializeSelection([], null)).toBeNull()
    expect(serializeSelection(null, null)).toBeNull()
  })

  it("previous 없으면 키 생략 (gg omitempty 호환)", () => {
    const json = serializeSelection(["main"], null)
    if (!json) throw new Error("json이 null이면 안 됩니다")
    const parsed = JSON.parse(json)
    expect(Object.keys(parsed)).toEqual(["branches"])
    expect("previous" in parsed).toBe(false)
  })
})

describe("selection: 파일 I/O", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkTempDir()
    await mkdir(join(dir, ".git-graph"), { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("serializeSelection 결과를 파일에 쓰고 parseSelectionFile로 읽기", async () => {
    const json = serializeSelection(["@main", "@current"])
    if (!json) throw new Error("json이 null이면 안 됩니다")
    await writeFile(join(dir, SELECTION_PATH), json, "utf-8")
    const text = await Bun.file(join(dir, SELECTION_PATH)).text()
    const back = parseSelectionFile(text)
    expect(back?.branches).toEqual(["@main", "@current"])
  })
})

async function mkTempDir(): Promise<string> {
  const base = join(tmpdir(), `soopgil-sel-${Date.now()}`)
  await mkdir(base, { recursive: true })
  return base
}
