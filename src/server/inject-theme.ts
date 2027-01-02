// index.html 의 <html> 에 data-theme / data-appearance 를 심는다 — client 가 뜨기 전 첫 페인트부터 설정한 테마로 그린다.
// config 값 검증은 parseConfig 가 이미 했다.
import { APPEARANCES, type Appearance, THEMES, type Theme } from "../shared/schemas.ts"

const isTheme = (v: string | null): v is Theme => THEMES.some((t) => t === v)
const isAppearance = (v: string | null): v is Appearance => APPEARANCES.some((a) => a === v)

// URL 의 theme·appearance 는 그 page 에만 config 를 덮는다 — Tern plugin 이 Tern 의 지금 모양을 실어 보낸다.
// browser block 은 Tern 이 아니라 OS 의 light/dark 를 따르므로, Tern 을 Dark 로 고정해 두면 이것 없이는 어긋난다
export function injectTheme(
  html: string,
  config: { readonly theme: Theme; readonly appearance: Appearance },
  query: URLSearchParams,
): string {
  const t = query.get("theme")
  const a = query.get("appearance")
  const theme = isTheme(t) ? t : config.theme
  const appearance = isAppearance(a) ? a : config.appearance
  return html.replace(
    /(<html\b[^>]*?)>/i,
    `$1 data-theme="${theme}" data-appearance="${appearance}">`,
  )
}
