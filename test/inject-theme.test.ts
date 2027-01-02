import { describe, expect, it } from "bun:test"
import { injectTheme } from "../src/server/inject-theme.ts"

const BASE = '<!DOCTYPE html>\n<html lang="ko">\n<head></head>\n<body></body>\n</html>'
const CONFIG = { theme: "forest", appearance: "system" } as const

describe("injectTheme", () => {
  it("설정한 palette·appearance 를 기존 속성을 남긴 채 <html> 에 심는다", () => {
    expect(
      injectTheme(BASE, { theme: "dracula", appearance: "light" }, new URLSearchParams()),
    ).toBe(
      '<!DOCTYPE html>\n<html lang="ko" data-theme="dracula" data-appearance="light">\n<head></head>\n<body></body>\n</html>',
    )
  })

  // Tern plugin 이 Tern 의 지금 모양을 URL 에 실어 보낸다 — browser block 이 OS 를 따라 어긋나는 것을 막는다
  it("URL 의 theme·appearance 가 그 page 에서 config 를 덮는다", () => {
    const html = injectTheme(BASE, CONFIG, new URLSearchParams("theme=dracula&appearance=dark"))
    expect(html).toContain('data-theme="dracula" data-appearance="dark"')
  })

  it("알 수 없는 값은 무시하고 config 를 쓴다", () => {
    const html = injectTheme(BASE, CONFIG, new URLSearchParams('theme=nord&appearance="><x'))
    expect(html).toContain('data-theme="forest" data-appearance="system"')
  })
})
