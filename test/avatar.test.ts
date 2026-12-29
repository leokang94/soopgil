import { describe, expect, it } from "bun:test"
import { createHash } from "node:crypto"
import { avatarUrl } from "../src/server/avatar.ts"

describe("avatarUrl: GitHub noreply (id+login 형식)", () => {
  it("숫자 id 포함 noreply → avatars.githubusercontent.com", () => {
    const url = avatarUrl("33706773+leokang94@users.noreply.github.com")
    expect(url).toBe("https://avatars.githubusercontent.com/u/33706773?s=64&v=4")
  })

  it("대소문자 무관 — 도메인 대문자여도 인식", () => {
    const url = avatarUrl("12345+Bob@users.noreply.GitHub.com")
    expect(url).toBe("https://avatars.githubusercontent.com/u/12345?s=64&v=4")
  })
})

describe("avatarUrl: GitHub noreply (login 전용 형식)", () => {
  it("login만 있는 noreply → github.com/<login>.png", () => {
    const url = avatarUrl("octocat@users.noreply.github.com")
    expect(url).toBe("https://github.com/octocat.png?size=64")
  })
})

describe("avatarUrl: Gravatar", () => {
  it("일반 이메일 → Gravatar URL(sha256)", () => {
    const hash = createHash("sha256").update("user@example.com").digest("hex")
    const url = avatarUrl("user@example.com")
    expect(url).toBe(`https://www.gravatar.com/avatar/${hash}?s=64&d=404`)
  })

  it("앞뒤 공백·대소문자를 정규화해 Gravatar 해시 계산", () => {
    const hash = createHash("sha256").update("user@example.com").digest("hex")
    const url = avatarUrl("  User@Example.COM  ")
    expect(url).toBe(`https://www.gravatar.com/avatar/${hash}?s=64&d=404`)
  })
})

describe("avatarUrl: 빈 이메일", () => {
  it("빈 문자열 → undefined", () => {
    expect(avatarUrl("")).toBeUndefined()
  })
})

describe("avatarUrl: 메모", () => {
  it("같은 이메일 두 번 호출 시 동일 참조 반환", () => {
    const a = avatarUrl("memo@example.com")
    const b = avatarUrl("memo@example.com")
    expect(a).toBe(b)
  })
})
