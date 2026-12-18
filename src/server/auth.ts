// 토큰 인증 — 쿼리 파라미터로 토큰을 받으면 HttpOnly 쿠키로 교환하고 리다이렉트
// 이후 모든 요청은 쿠키로 인증한다. 서버는 127.0.0.1에만 바인딩되므로 CSRF 위험이 없다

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

// 요청에 올바른 토큰이 있는지 확인한다
export function isAuthenticated(req: Request, serverToken: string): boolean {
  const cookie = extractCookieToken(req.headers.get("cookie"))
  return cookie === serverToken
}

// ?t=TOKEN 쿼리가 있으면 쿠키를 설정하고 토큰 없이 같은 URL로 리다이렉트
export function tryTokenExchange(req: Request, serverToken: string): Response | null {
  const url = new URL(req.url)
  const queryToken = url.searchParams.get("t")
  if (!queryToken) return null
  if (queryToken !== serverToken) {
    return new Response("Unauthorized", { status: 401 })
  }

  // 쿼리에서 't' 파라미터를 제거한 URL로 리다이렉트
  url.searchParams.delete("t")
  const location =
    url.pathname + (url.searchParams.size > 0 ? `?${url.searchParams}` : "") + url.hash

  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Set-Cookie": `${COOKIE_NAME}=${serverToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
    },
  })
}

// 인증 실패 응답
export function unauthorized(): Response {
  return new Response("Unauthorized", {
    status: 401,
    headers: { "WWW-Authenticate": "Cookie" },
  })
}
