// 지금 화면에 칠해진 palette·appearance — <html data-theme/data-appearance> 와 언제나 같다.
// 서버가 HTML 에 심은 값으로 시작하고, header 의 t 키와 Settings 미리보기가 같은 곳을 고쳐 서로 어긋나지 않는다.
import { createSignal } from "solid-js"
import type { Appearance, Theme } from "../shared/schemas.ts"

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
