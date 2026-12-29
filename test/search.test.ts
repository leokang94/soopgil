// 검색 로직 테스트 — 스마트케이스, 범위별 매치, 복사 값
import { describe, expect, it } from "bun:test"
import type { CommitRow } from "../src/shared/schemas.ts"
import {
  copyValue,
  executeSearch,
  matchesCommit,
  nextScope,
  scopeLabel,
  smartcaseContains,
  stepMatch,
} from "../src/shared/search.ts"

function makeCommit(overrides: Partial<CommitRow> = {}): CommitRow {
  return {
    hash: "abc1234567890",
    shortHash: "abc1234",
    parents: [],
    author: "홍길동",
    authorEmail: "hong@example.com",
    authorDate: 1700000000,
    commitDate: 1700000000,
    subject: "feat: 새 기능 추가",
    refs: [],
    ...overrides,
  }
}

// ── smartcaseContains ─────────────────────────────────────────────────────────

describe("smartcaseContains", () => {
  it("소문자 쿼리는 대소문자 무시", () => {
    expect(smartcaseContains("Hello World", "hello")).toBe(true)
    expect(smartcaseContains("HELLO", "hello")).toBe(true)
    expect(smartcaseContains("hello", "world")).toBe(false)
  })

  it("대문자 쿼리는 대소문자 구분", () => {
    expect(smartcaseContains("Hello", "Hello")).toBe(true)
    expect(smartcaseContains("hello", "Hello")).toBe(false)
    expect(smartcaseContains("HELLO", "Hello")).toBe(false)
  })

  it("빈 쿼리는 false", () => {
    expect(smartcaseContains("anything", "")).toBe(false)
  })

  it("한글 쿼리 — 소문자 없으므로 대소문자 구분 없이 포함 검사", () => {
    expect(smartcaseContains("새 기능 추가", "기능")).toBe(true)
    expect(smartcaseContains("새 기능 추가", "버그")).toBe(false)
  })
})

// ── matchesCommit ─────────────────────────────────────────────────────────────

describe("matchesCommit", () => {
  it("통합 범위: hash 일치", () => {
    const c = makeCommit({ hash: "deadbeef1234" })
    expect(matchesCommit(c, "deadbeef", "unified")).toBe(true)
  })

  it("통합 범위: subject 일치", () => {
    const c = makeCommit({ subject: "fix: 버그 수정" })
    expect(matchesCommit(c, "버그", "unified")).toBe(true)
  })

  it("통합 범위: author 일치", () => {
    const c = makeCommit({ author: "홍길동" })
    expect(matchesCommit(c, "홍길동", "unified")).toBe(true)
  })

  it("통합 범위: ref 이름 일치", () => {
    const c = makeCommit({
      refs: [
        {
          type: "branch",
          name: "feature/my-feature",
          hash: "abc",
          current: false,
        },
      ],
    })
    expect(matchesCommit(c, "my-feature", "unified")).toBe(true)
  })

  it("브랜치 범위: ref 이름만 검색", () => {
    const c = makeCommit({
      subject: "main topic",
      refs: [{ type: "branch", name: "feature/x", hash: "abc", current: false }],
    })
    expect(matchesCommit(c, "feature", "branch")).toBe(true)
    expect(matchesCommit(c, "main", "branch")).toBe(false) // subject는 검색 안 함
  })

  it("커밋 메시지 범위: subject만 검색", () => {
    const c = makeCommit({
      subject: "refactor: 코드 정리",
      author: "홍길동",
    })
    expect(matchesCommit(c, "코드 정리", "message")).toBe(true)
    expect(matchesCommit(c, "홍길동", "message")).toBe(false) // author는 검색 안 함
  })

  it("빈 쿼리는 false", () => {
    const c = makeCommit()
    expect(matchesCommit(c, "", "unified")).toBe(false)
  })

  it("스마트케이스 — 대소문자 구분", () => {
    const c = makeCommit({ subject: "Fix: Bug resolved" })
    expect(matchesCommit(c, "fix", "message")).toBe(true) // 소문자 → 무시
    expect(matchesCommit(c, "Fix", "message")).toBe(true) // 대소문자 구분 → 일치
    expect(matchesCommit(c, "FIX", "message")).toBe(false) // 대소문자 구분 → 불일치
  })

  it("한글 쿼리 — 통합 범위", () => {
    const c = makeCommit({ subject: "feat: 한글 커밋 메시지" })
    expect(matchesCommit(c, "한글", "unified")).toBe(true)
    expect(matchesCommit(c, "일본어", "unified")).toBe(false)
  })
})

// ── copyValue ─────────────────────────────────────────────────────────────────

describe("copyValue", () => {
  const c = makeCommit({
    hash: "fullhash1234567890",
    subject: "feat: 복사 테스트",
    refs: [
      { type: "branch", name: "feature/copy-test", hash: "abc", current: false },
      { type: "remote", name: "origin/main", hash: "abc", current: false },
    ],
  })

  it("통합 범위 → 전체 해시 반환", () => {
    expect(copyValue(c, "feat", "unified")).toBe("fullhash1234567890")
  })

  it("커밋 메시지 범위 → subject 반환", () => {
    expect(copyValue(c, "복사", "message")).toBe("feat: 복사 테스트")
  })

  it("브랜치 범위 → 매치된 ref 이름 반환", () => {
    expect(copyValue(c, "feature", "branch")).toBe("feature/copy-test")
    expect(copyValue(c, "origin", "branch")).toBe("origin/main")
  })

  it("브랜치 범위 — 매치 없으면 빈 문자열", () => {
    expect(copyValue(c, "nonexistent", "branch")).toBe("")
  })
})

// ── executeSearch ─────────────────────────────────────────────────────────────

describe("executeSearch", () => {
  const commits = [
    makeCommit({ hash: "aaa", subject: "feat: 기능 A" }),
    makeCommit({ hash: "bbb", subject: "fix: 버그 수정" }),
    makeCommit({ hash: "ccc", subject: "feat: 기능 B" }),
  ]

  it("일치하는 인덱스 목록 반환", () => {
    const matches = executeSearch(commits, "feat", "message")
    expect(matches).toEqual([0, 2])
  })

  it("매치 없으면 빈 배열", () => {
    expect(executeSearch(commits, "nonexistent", "unified")).toEqual([])
  })

  it("빈 쿼리는 빈 배열", () => {
    expect(executeSearch(commits, "", "unified")).toEqual([])
  })
})

// ── stepMatch ─────────────────────────────────────────────────────────────────

describe("stepMatch", () => {
  it("다음 매치 (wrap-around)", () => {
    expect(stepMatch(3, 0, 1)).toBe(1)
    expect(stepMatch(3, 2, 1)).toBe(0) // wrap
  })

  it("이전 매치 (wrap-around)", () => {
    expect(stepMatch(3, 0, -1)).toBe(2) // wrap
    expect(stepMatch(3, 1, -1)).toBe(0)
  })

  it("매치 없으면 -1", () => {
    expect(stepMatch(0, -1, 1)).toBe(-1)
  })

  it("인덱스 -1에서 시작: n=0, N=마지막", () => {
    expect(stepMatch(3, -1, 1)).toBe(0)
    expect(stepMatch(3, -1, -1)).toBe(2)
  })
})

// ── scopeLabel / nextScope ────────────────────────────────────────────────────

describe("scopeLabel / nextScope", () => {
  it("범위 레이블", () => {
    expect(scopeLabel("unified")).toBe("통합")
    expect(scopeLabel("branch")).toBe("브랜치")
    expect(scopeLabel("message")).toBe("커밋 메시지")
  })

  it("범위 순환", () => {
    expect(nextScope("unified")).toBe("branch")
    expect(nextScope("branch")).toBe("message")
    expect(nextScope("message")).toBe("unified")
  })
})
