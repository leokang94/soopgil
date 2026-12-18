import { describe, expect, it } from "bun:test"
import {
  extractCookieToken,
  isAuthenticated,
  tryTokenExchange,
  unauthorized,
} from "../src/server/auth.ts"
import { startServer } from "../src/server/index.ts"

describe("auth helpers", () => {
  it("extractCookieToken: 토큰 추출", () => {
    expect(extractCookieToken("soopgil_token=abc123")).toBe("abc123")
    expect(extractCookieToken("other=x; soopgil_token=tok")).toBe("tok")
    expect(extractCookieToken("soopgil_token=x; other=y")).toBe("x")
    expect(extractCookieToken(null)).toBeUndefined()
    expect(extractCookieToken("other=val")).toBeUndefined()
  })

  it("isAuthenticated: 올바른 쿠키는 통과", () => {
    const req = new Request("http://127.0.0.1/api/snapshot", {
      headers: { Cookie: "soopgil_token=secret" },
    })
    expect(isAuthenticated(req, "secret")).toBe(true)
  })

  it("isAuthenticated: 틀린 토큰은 거부", () => {
    const req = new Request("http://127.0.0.1/api/snapshot", {
      headers: { Cookie: "soopgil_token=wrong" },
    })
    expect(isAuthenticated(req, "secret")).toBe(false)
  })

  it("isAuthenticated: 쿠키 없으면 거부", () => {
    const req = new Request("http://127.0.0.1/api/snapshot")
    expect(isAuthenticated(req, "secret")).toBe(false)
  })

  it("tryTokenExchange: ?t=TOKEN → 302 + Set-Cookie", () => {
    const req = new Request("http://127.0.0.1/?t=mytoken&root=/x")
    const res = tryTokenExchange(req, "mytoken")
    if (!res) throw new Error("res가 null이면 안 됩니다")
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/?root=%2Fx")
    expect(res.headers.get("set-cookie")).toContain("soopgil_token=mytoken")
    expect(res.headers.get("set-cookie")).toContain("HttpOnly")
  })

  it("tryTokenExchange: 틀린 토큰 → 401", () => {
    const req = new Request("http://127.0.0.1/?t=wrong")
    const res = tryTokenExchange(req, "real")
    expect(res?.status).toBe(401)
  })

  it("tryTokenExchange: 쿼리 없으면 null", () => {
    const req = new Request("http://127.0.0.1/")
    expect(tryTokenExchange(req, "tok")).toBeNull()
  })

  it("unauthorized: 401", () => {
    expect(unauthorized().status).toBe(401)
  })
})

// 실제 서버 통합 테스트
describe("server auth integration", () => {
  let stop: () => void
  let port: number
  const TOKEN = "test-integration-token"

  it("서버 시작 및 인증 없이 /api/snapshot → 401", async () => {
    const srv = await startServer({ port: 0, token: TOKEN })
    port = srv.port
    stop = srv.stop

    const res = await fetch(`http://127.0.0.1:${port}/api/snapshot?root=/tmp`)
    expect(res.status).toBe(401)
    stop()
  })

  it("쿠키 없이 비-API 경로 (GET /) → 401", async () => {
    const srv = await startServer({ port: 0, token: TOKEN })
    const res = await fetch(`http://127.0.0.1:${srv.port}/`)
    expect(res.status).toBe(401)
    srv.stop()
  })

  it("?t=TOKEN으로 쿠키 교환 → 이후 쿠키로 /health 접근", async () => {
    const srv = await startServer({ port: 0, token: TOKEN })
    port = srv.port
    stop = srv.stop

    // 토큰 교환 — redirect 따라가지 않음
    const tokenRes = await fetch(`http://127.0.0.1:${port}/?t=${TOKEN}`, { redirect: "manual" })
    expect(tokenRes.status).toBe(302)
    const cookie = tokenRes.headers.get("set-cookie") ?? ""
    expect(cookie).toContain(`soopgil_token=${TOKEN}`)
    const cookieVal = cookie.split(";")[0] ?? ""

    // /health는 인증 불필요
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`)
    expect(healthRes.ok).toBe(true)
    const body = await healthRes.json()
    expect(body).toMatchObject({ ok: true })

    // /api/snapshot with cookie
    const snapRes = await fetch(`http://127.0.0.1:${port}/api/snapshot?root=/nonexistent`, {
      headers: { Cookie: cookieVal },
    })
    // git 에러가 나지만 500 (인증은 통과)
    expect(snapRes.status).not.toBe(401)

    stop()
  })
})
