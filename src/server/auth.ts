// 토큰 인증 — URL 의 ?t=TOKEN 또는 HttpOnly 쿠키 중 하나가 맞으면 통과한다.
// 서버는 127.0.0.1에만 바인딩되므로 CSRF 위험이 없다

const COOKIE_NAME = "soopgil_token"

// 쿠키 헤더에서 토큰을 추출한다
export function extractCookieToken(cookieHeader: string | null): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === COOKIE_NAME) {
      return part.slice(eq + 1).trim()
    }
  }
  return undefined
}

export interface AuthResult {
  readonly ok: boolean
  // 쿼리 토큰으로 들어왔고 쿠키가 아직 없을 때 응답에 붙일 Set-Cookie
  readonly setCookie?: string
}

// 쿼리 토큰은 URL 에서 지우지 않는다(redirect 없음). Tern 의 browser block 은 iOS 앱·web tab 같은
// 다른 기기가 같은 주소를 자기 webview 로 다시 불러오는데, 그쪽에는 이 브라우저의 쿠키가 없다.
// 쿠키는 page 가 부르는 API·SSE 요청(쿼리에 t 가 없다)을 위해 함께 심는다
export function authenticate(req: Request, serverToken: string): AuthResult {
  const cookie = extractCookieToken(req.headers.get("cookie"))
  if (cookie === serverToken) return { ok: true }
  if (new URL(req.url).searchParams.get("t") !== serverToken) return { ok: false }
  return {
    ok: true,
    setCookie: `${COOKIE_NAME}=${serverToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
  }
}

// 인증 실패 응답
export function unauthorized(): Response {
  return new Response("Unauthorized", {
    status: 401,
    headers: { "WWW-Authenticate": "Cookie" },
  })
}
