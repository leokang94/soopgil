// 지금 화면에 칠해진 palette·appearance — <html data-theme/data-appearance> 와 언제나 같다.
// 서버가 HTML 에 심은 값으로 시작하고, header 의 t 키와 Settings 미리보기가 같은 곳을 고쳐 서로 어긋나지 않는다.
import { createSignal } from "solid-js"
import type { Appearance, Theme } from "../shared/schemas.ts"
import { withoutThemeOverride } from "./nav-state.ts"

const root = document.documentElement
const [theme, setThemeSignal] = createSignal(root.dataset.theme as Theme)
const [appearance, setAppearanceSignal] = createSignal(root.dataset.appearance as Appearance)

export { appearance, theme }

export function applyTheme(next: Theme): void {
  root.dataset.theme = next
  setThemeSignal(next)
}

export function applyAppearance(next: Appearance): void {
  root.dataset.appearance = next
  setAppearanceSignal(next)
}

// URL 의 theme·appearance 는 ADE 가 연 page 에만 덮는 값이다. 사용자가 직접 바꿔 저장한 것만 지운다 — 남겨 두면 reload 때 저장한 선택 대신 다시 그 값이 칠해진다
export function dropThemeOverride(keys: readonly ("theme" | "appearance")[]): void {
  const search = withoutThemeOverride(location.search, keys)
  if (search === null) return
  history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`)
}
