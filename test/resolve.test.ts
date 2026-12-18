import { describe, expect, it } from "bun:test"
import type { RefResolver } from "../src/shared/resolve.ts"
import { pickMainBranch, resolveSelection } from "../src/shared/resolve.ts"

// 테스트용 resolver 팩토리
function makeResolver(locals: string[], origins: string[]): RefResolver {
  const localSet = new Set(locals)
  const originSet = new Set(origins)
  return {
    localBranchExists: (n) => localSet.has(n),
    originBranchExists: (n) => originSet.has(n),
  }
}

describe("resolveSelection: @all", () => {
  it("@all이 하나라도 있으면 --all 반환", () => {
    const r = resolveSelection(["@all"], "main", "feature", makeResolver(["main"], []))
    expect(r.refs).toEqual(["--all"])
    expect(r.firstParent).toBe(false)
  })

  it("@all이 다른 토큰과 섞여도 --all", () => {
    const r = resolveSelection(["@main", "@all"], "main", "feature", makeResolver(["main"], []))
    expect(r.refs).toEqual(["--all"])
  })
})

describe("resolveSelection: 토큰 해석", () => {
  it("@main은 로컬 main으로 해석", () => {
    const r = resolveSelection(["@main"], "main", undefined, makeResolver(["main"], []))
    expect(r.refs).toEqual(["main"])
  })

  it("@main이 로컬에 없으면 origin/main으로 해석", () => {
    const r = resolveSelection(["@main"], "main", undefined, makeResolver([], ["main"]))
    expect(r.refs).toEqual(["origin/main"])
  })

  it("@current가 없으면 (detached HEAD) 건너뜀", () => {
    const r = resolveSelection(["@current"], "main", undefined, makeResolver(["main"], []))
    // @current 해석 불가 → Focus fallback → main으로 해석
    expect(r.refs).toContain("main")
  })

  it("명시적 ref 이름은 존재 확인 후 그대로 사용", () => {
    const r = resolveSelection(["feature"], "main", "main", makeResolver(["feature", "main"], []))
    expect(r.refs).toContain("feature")
  })

  it("존재하지 않는 ref는 무시", () => {
    const r = resolveSelection(["ghost-branch"], "main", "main", makeResolver(["main"], []))
    // ghost-branch 해석 실패 → Focus fallback
    expect(r.refs).toContain("main")
  })
})

describe("resolveSelection: first-parent 규칙", () => {
  it("정확히 {@main, @current}이고 main ≠ current → firstParent true", () => {
    const r = resolveSelection(
      ["@main", "@current"],
      "main",
      "feature",
      makeResolver(["main", "feature"], []),
    )
    expect(r.firstParent).toBe(true)
  })

  it("순서가 뒤집혀도 firstParent", () => {
    const r = resolveSelection(
      ["@current", "@main"],
      "main",
      "feature",
      makeResolver(["main", "feature"], []),
    )
    expect(r.firstParent).toBe(true)
  })

  it("main === current → firstParent false", () => {
    const r = resolveSelection(["@main", "@current"], "main", "main", makeResolver(["main"], []))
    expect(r.firstParent).toBe(false)
  })

  it("@all → firstParent 항상 false", () => {
    const r = resolveSelection(["@all"], "main", "feature", makeResolver(["main", "feature"], []))
    expect(r.firstParent).toBe(false)
  })

  it("명시적 브랜치 목록 → firstParent false", () => {
    const r = resolveSelection(
      ["main", "feature"],
      "main",
      "feature",
      makeResolver(["main", "feature"], []),
    )
    expect(r.firstParent).toBe(false)
  })
})

describe("resolveSelection: fallback", () => {
  it("아무 ref도 해석되지 않으면 Focus로 재귀 fallback", () => {
    const r = resolveSelection(["ghost"], "main", "feature", makeResolver(["main", "feature"], []))
    // Focus fallback: main + feature refs
    expect(r.refs.length).toBeGreaterThan(0)
  })

  it("Focus fallback 중 main도 없으면 --all", () => {
    const r = resolveSelection(["ghost"], "main", undefined, makeResolver([], []))
    expect(r.refs).toEqual(["--all"])
  })
})

describe("pickMainBranch", () => {
  it("로컬 main 우선", () => {
    expect(pickMainBranch(new Set(["main", "master"]), new Set(["main"]), undefined)).toBe("main")
  })

  it("로컬 master: main 없으면", () => {
    expect(pickMainBranch(new Set(["master"]), new Set(), undefined)).toBe("master")
  })

  it("origin/HEAD 타겟 사용", () => {
    expect(pickMainBranch(new Set(), new Set(["develop"]), "develop")).toBe("develop")
  })

  it("origin main/master fallback", () => {
    expect(pickMainBranch(new Set(), new Set(["master"]), undefined)).toBe("master")
  })

  it("모두 없으면 main", () => {
    expect(pickMainBranch(new Set(), new Set(), undefined)).toBe("main")
  })
})
