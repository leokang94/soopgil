import { createHash } from "node:crypto"

// GitHub noreply 주소 패턴 — 두 형식을 각각 처리한다
const NOREPLY_ID = /^(\d+)\+[^@]+@users\.noreply\.github\.com$/i
const NOREPLY_LOGIN = /^([^@]+)@users\.noreply\.github\.com$/i

// email 별로 한 번만 계산하도록 메모
const cache = new Map<string, string | undefined>()

export function avatarUrl(email: string): string | undefined {
  if (!email) return undefined

  if (cache.has(email)) return cache.get(email)

  let url: string | undefined

  const idMatch = email.match(NOREPLY_ID)
  if (idMatch) {
    url = `https://avatars.githubusercontent.com/u/${idMatch[1]}?s=64&v=4`
  } else {
    const loginMatch = email.match(NOREPLY_LOGIN)
    if (loginMatch) {
      url = `https://github.com/${loginMatch[1]}.png?size=64`
    } else {
      // Gravatar: trim + lowercase → sha256
      const normalized = email.trim().toLowerCase()
      const hash = createHash("sha256").update(normalized).digest("hex")
      url = `https://www.gravatar.com/avatar/${hash}?s=64&d=404`
    }
  }

  cache.set(email, url)
  return url
}
