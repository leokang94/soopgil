import { describe, expect, it } from "bun:test"
import { injectTheme } from "../src/server/inject-theme.ts"

const BASE = '<!DOCTYPE html>\n<html lang="ko">\n<head></head>\n<body></body>\n</html>'

describe("injectTheme", () => {
  it("설정한 palette·appearance 를 기존 속성을 남긴 채 <html> 에 심는다", () => {
    expect(injectTheme(BASE, { theme: "dracula", appearance: "light" })).toBe(
      '<!DOCTYPE html>\n<html lang="ko" data-theme="dracula" data-appearance="light">\n<head></head>\n<body></body>\n</html>',
    )
  })
})
