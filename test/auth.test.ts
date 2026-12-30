import { describe, expect, it } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { authenticate, extractCookieToken, unauthorized } from "../src/server/auth.ts"
import { startServer } from "../src/server/index.ts"

describe("auth helpers", () => {
  it("extractCookieToken: 토큰 추출", () => {
    expect(extractCookieToken("soopgil_token=abc123")).toBe("abc123")
    expect(extractCookieToken("other=x; soopgil_token=tok")).toBe("tok")
    expect(extractCookieToken("soopgil_token=x; other=y")).toBe("x")
    expect(extractCookieToken(null)).toBeUndefined()
    expect(extractCookieToken("other=val")).toBeUndefined()
  })

  it("authenticate: 올바른 쿠키는 통과, 쿠키를 다시 심지 않는다", () => {
    const req = new Request("http://127.0.0.1/api/snapshot", {
      headers: { Cookie: "soopgil_token=secret" },
    })
    expect(authenticate(req, "secret")).toEqual({ ok: true })
  })

  it("authenticate: 틀린 쿠키·쿠키 없음은 거부", () => {
    const wrong = new Request("http://127.0.0.1/api/snapshot", {
      headers: { Cookie: "soopgil_token=wrong" },
    })
    expect(authenticate(wrong, "secret").ok).toBe(false)
    expect(authenticate(new Request("http://127.0.0.1/api/snapshot"), "secret").ok).toBe(false)
  })

  it("authenticate: 쿠키 없이 ?t=TOKEN 이면 통과하고 쿠키를 심는다", () => {
    const res = authenticate(new Request("http://127.0.0.1/?t=mytoken&root=/x"), "mytoken")
    expect(res.ok).toBe(true)
    expect(res.setCookie).toContain("soopgil_token=mytoken")
    expect(res.setCookie).toContain("HttpOnly")
  })

  it("authenticate: 틀린 ?t= 는 거부", () => {
    expect(authenticate(new Request("http://127.0.0.1/?t=wrong"), "real").ok).toBe(false)
  })

  it("unauthorized: 401", () => {
    expect(unauthorized().status).toBe(401)
  })
})

// 실제 서버 통합 테스트
describe("server auth integration", () => {
  const TOKEN = "test-integration-token"

  it("인증 없이 /api/snapshot·GET / → 401", async () => {
    const srv = await startServer({ port: 0, token: TOKEN })
    try {
      expect((await fetch(`http://127.0.0.1:${srv.port}/api/snapshot?root=/tmp`)).status).toBe(401)
      expect((await fetch(`http://127.0.0.1:${srv.port}/`)).status).toBe(401)
    } finally {
      srv.stop()
    }
  })

  // 쿠키가 없는 다른 기기(iOS Tern 의 browser block 등)가 같은 주소를 다시 불러오는 경우
  it("?t=TOKEN 주소는 redirect 없이 page 를 내고, 심은 쿠키로 API 를 부른다", async () => {
    // dist/client 가 없는 환경에서도 page 응답을 확인하도록 index.html 을 직접 넣는다
    const dir = await mkdtemp(join(tmpdir(), "soopgil-auth-"))
    const index = join(dir, "index.html")
    await writeFile(index, "<!doctype html><html><body>soopgil</body></html>")
    const srv = await startServer({
      port: 0,
      token: TOKEN,
      staticFiles: new Map([["index.html", index]]),
    })
    const page = `http://127.0.0.1:${srv.port}/?t=${TOKEN}&root=/x`
    try {
      const first = await fetch(page, { redirect: "manual" })
      expect(first.status).toBe(200)
      expect(first.headers.get("location")).toBeNull()
      expect(await first.text()).toContain("soopgil")
      const cookie = first.headers.get("set-cookie") ?? ""
      expect(cookie).toContain(`soopgil_token=${TOKEN}`)

      // 같은 주소를 쿠키 없이 다시 불러와도 page 가 나온다
      const again = await fetch(page, { redirect: "manual" })
      expect(again.status).toBe(200)
      expect(again.headers.get("location")).toBeNull()
      expect(await again.text()).toContain("soopgil")

      const snapRes = await fetch(`http://127.0.0.1:${srv.port}/api/snapshot?root=/nonexistent`, {
        headers: { Cookie: cookie.split(";")[0] ?? "" },
      })
      // git 에러가 나지만 인증은 통과
      expect(snapRes.status).not.toBe(401)
    } finally {
      srv.stop()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
