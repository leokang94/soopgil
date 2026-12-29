import { describe, expect, it } from "bun:test"
import { buildChips, type ChipDef } from "../src/shared/ref-chips.ts"
import type { Ref } from "../src/shared/schemas.ts"

function ref(partial: { type: Ref["type"]; name: string } & Partial<Ref>): Ref {
  return { hash: "abc0000", current: false, ...partial }
}

type BranchLike = Extract<ChipDef, { kind: "head" | "branch" }>

function asBranchLike(c: ChipDef): BranchLike {
  if (c.kind !== "head" && c.kind !== "branch") throw new Error(`unexpected kind: ${c.kind}`)
  return c
}

describe("buildChips", () => {
  it("여러 remote 가 같은 local branch 를 가리킬 때 이름 목록을 모두 보존한다", () => {
    const refs: Ref[] = [
      ref({ type: "branch", name: "main", current: true }),
      ref({ type: "remote", name: "origin/main" }),
      ref({ type: "remote", name: "upstream/main" }),
    ]
    const chips = buildChips(refs)
    // remote 두 개가 branch chip 하나로 합쳐진다
    expect(chips.length).toBe(1)
    const chip = asBranchLike(chips[0]!)
    expect(chip.kind).toBe("head")
    expect(chip.hasRemote).toBe(true)
    expect(chip.remoteNames).toContain("origin/main")
    expect(chip.remoteNames).toContain("upstream/main")
  })

  it("synced: true 만 있는 입력에서도 hasRemote 와 remoteNames 를 채운다", () => {
    // snapshot.ts 가 origin/main 을 제거하고 synced: true 를 남긴 상태
    const refs: Ref[] = [ref({ type: "branch", name: "main", current: true, synced: true })]
    const chips = buildChips(refs)
    expect(chips.length).toBe(1)
    const chip = asBranchLike(chips[0]!)
    expect(chip.kind).toBe("head")
    expect(chip.hasRemote).toBe(true)
    expect(chip.remoteNames).toEqual(["origin/main"])
  })

  it("detached HEAD: branch chip 이 없으면 HEAD chip 을 보여준다", () => {
    const refs: Ref[] = [ref({ type: "head", name: "HEAD", current: true })]
    const chips = buildChips(refs)
    expect(chips.length).toBe(1)
    const chip = asBranchLike(chips[0]!)
    expect(chip.kind).toBe("head")
    expect(chip.name).toBe("HEAD")
  })

  it("branch 가 있으면 HEAD ref 는 중복이므로 chip 을 만들지 않는다", () => {
    const refs: Ref[] = [
      ref({ type: "head", name: "HEAD →", current: true }),
      ref({ type: "branch", name: "main", current: true }),
    ]
    const chips = buildChips(refs)
    // HEAD ref 는 생략, branch 하나만 head chip 으로
    expect(chips.length).toBe(1)
    const chip = asBranchLike(chips[0]!)
    expect(chip.kind).toBe("head")
    expect(chip.name).toBe("main")
  })

  it("origin/HEAD 와 upstream/HEAD 는 숨기고 origin/feature/HEAD 는 유지한다", () => {
    const refs: Ref[] = [
      ref({ type: "remote", name: "origin/HEAD" }),
      ref({ type: "remote", name: "upstream/HEAD" }),
      ref({ type: "remote", name: "origin/feature/HEAD" }),
    ]
    const chips = buildChips(refs)
    expect(chips.length).toBe(1)
    const chip = chips[0]!
    expect(chip.kind).toBe("remote")
    if (chip.kind !== "remote") throw new Error("unexpected kind")
    expect(chip.fullName).toBe("origin/feature/HEAD")
  })

  it("tag chip 을 올바르게 생성한다", () => {
    const refs: Ref[] = [ref({ type: "tag", name: "v1.0.0" }), ref({ type: "tag", name: "v2.0.0" })]
    const chips = buildChips(refs)
    expect(chips.length).toBe(2)
    expect(chips.every((c) => c.kind === "tag")).toBe(true)
    expect(chips.map((c) => (c.kind === "tag" ? c.name : ""))).toEqual(["v1.0.0", "v2.0.0"])
  })
})
