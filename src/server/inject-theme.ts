// index.html 의 <html> 에 data-theme / data-appearance 를 심는다 — client 가 뜨기 전 첫 페인트부터 설정한 테마로 그린다.
// 값 검증은 parseConfig 가 이미 했다.
import type { Appearance, Theme } from "../shared/schemas.ts"

export function injectTheme(
  html: string,
  config: { readonly theme: Theme; readonly appearance: Appearance },
): string {
  return html.replace(
    /(<html\b[^>]*?)>/i,
    `$1 data-theme="${config.theme}" data-appearance="${config.appearance}">`,
  )
}
