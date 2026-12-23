import { describe, expect, it } from "bun:test"
import { pickInitialTarget } from "../src/shared/initial-target.ts"

describe("pickInitialTarget", () => {
  it("URL target 이 로드된 대상 중에 있으면 URL target 을 돌려준다", () => {
    const ids = new Set(["clipboard", "tern:5", "file"])
    expect(pickInitialTarget("tern:5", ids, null)).toBe("tern:5")
  })

  it("URL target 이 로드된 대상에 없으면 localStorage 값을 쓴다", () => {
    const ids = new Set(["clipboard", "file"])
    expect(pickInitialTarget("tern:5", ids, "file")).toBe("file")
  })

  it("URL target 이 없으면 localStorage 값을 쓴다", () => {
    const ids = new Set(["clipboard", "tern:5"])
    expect(pickInitialTarget(null, ids, "tern:5")).toBe("tern:5")
  })

  it("URL target 도 localStorage 도 없으면 clipboard 를 기본으로 쓴다", () => {
    const ids = new Set(["clipboard"])
    expect(pickInitialTarget(null, ids, null)).toBe("clipboard")
  })

  it("대상이 아직 로드되지 않았으면 URL target 을 쓰지 않는다", () => {
    const ids = new Set<string>()
    expect(pickInitialTarget("tern:5", ids, "file")).toBe("file")
  })
})
