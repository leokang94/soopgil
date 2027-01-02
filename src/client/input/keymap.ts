// 키보드 단축키 테이블 — 스코프별로 키를 Action 에 매핑한다.
// app-shell.tsx 의 onKeyDown 스위치와 changes-view.tsx 의 onKeyDown 스위치를 모두 대체한다.
// 수정자 Ctrl 만 바인딩에 쓴다 — Meta·Alt 는 브라우저·OS 단축키라 input-root 가 걸러낸다.
// 입력창 안의 키(검색창 Tab·Enter, commit Ctrl+Enter)는 그 입력창이 직접 처리한다.

import type { Action } from "./actions.ts"

// 스코프: 포커스가 어느 레이어에 있는지를 나타낸다
export type KeyScope = "graph" | "detail" | "diff" | "picker"

export interface KeyBinding {
  readonly scope: KeyScope
  readonly key: string
  // shift 가 없어야 하는 바인딩인데 shift 가 눌린 경우 건너뛴다
  readonly requireShift?: boolean
  // Ctrl 과 함께 눌렀을 때만 — 없으면 Ctrl 없이 눌렀을 때만 맞는다
  readonly ctrl?: boolean
  readonly action: Action
}

// 테이블 — 같은 키라도 스코프에 따라 다른 Action 이 간다
export const KEYMAP: readonly KeyBinding[] = [
  // ── graph 스코프 ─────────────────────────────────────────────────────────
  { scope: "graph", key: "j", action: { type: "moveCursor", delta: 1 } },
  { scope: "graph", key: "ArrowDown", action: { type: "moveCursor", delta: 1 } },
  { scope: "graph", key: "k", action: { type: "moveCursor", delta: -1 } },
  { scope: "graph", key: "ArrowUp", action: { type: "moveCursor", delta: -1 } },
  { scope: "graph", key: "Enter", action: { type: "openSelected" } },
  { scope: "graph", key: "Escape", action: { type: "back" } },
  { scope: "graph", key: "b", action: { type: "openSheet", sheet: "branches" } },
  { scope: "graph", key: ",", action: { type: "openSheet", sheet: "settings" } },
  { scope: "graph", key: "t", action: { type: "cycleAppearance" } },
  { scope: "graph", key: "f", action: { type: "focusToggle" } },
  { scope: "graph", key: "/", action: { type: "openSearch" } },
  { scope: "graph", key: "n", action: { type: "stepSearchMatch", delta: 1 } },
  { scope: "graph", key: "N", action: { type: "stepSearchMatch", delta: -1 } },
  { scope: "graph", key: "g", action: { type: "cursorFirst" } },
  { scope: "graph", key: "G", action: { type: "cursorLast" } },
  // 검색을 확정한 뒤 현재 매치의 scope 별 값을 복사한다(gg 와 같다)
  { scope: "graph", key: "y", ctrl: true, action: { type: "copySearchMatch" } },

  // ── detail 스코프 ────────────────────────────────────────────────────────
  // 커밋 detail 패널이 열린 상태 — j/k 는 파일 목록을 이동한다 (그래프 커서 아님)
  // 핸들러(CommitDetailPanel/TargetDetailPanel)가 moveCursor 를 먼저 가로채고 true 를 반환한다.
  // 그래프 커서 이동(앱 핸들러 moveCursor)에는 도달하지 않는다.
  { scope: "detail", key: "j", action: { type: "moveCursor", delta: 1 } },
  { scope: "detail", key: "ArrowDown", action: { type: "moveCursor", delta: 1 } },
  { scope: "detail", key: "k", action: { type: "moveCursor", delta: -1 } },
  { scope: "detail", key: "ArrowUp", action: { type: "moveCursor", delta: -1 } },
  { scope: "detail", key: "Enter", action: { type: "openSelected" } },
  { scope: "detail", key: "Escape", action: { type: "back" } },
  { scope: "detail", key: "b", action: { type: "openSheet", sheet: "branches" } },
  { scope: "detail", key: ",", action: { type: "openSheet", sheet: "settings" } },
  { scope: "detail", key: "t", action: { type: "cycleAppearance" } },
  { scope: "detail", key: "f", action: { type: "focusToggle" } },
  { scope: "detail", key: "/", action: { type: "openSearch" } },
  { scope: "detail", key: "n", action: { type: "stepSearchMatch", delta: 1 } },
  { scope: "detail", key: "N", action: { type: "stepSearchMatch", delta: -1 } },
  { scope: "detail", key: "g", action: { type: "cursorFirst" } },
  { scope: "detail", key: "G", action: { type: "cursorLast" } },
  { scope: "detail", key: "y", ctrl: true, action: { type: "copySearchMatch" } },

  // ── diff 스코프 ──────────────────────────────────────────────────────────
  // changes-view.tsx 의 모든 단축키를 여기에 선언한다.
  // j/k → 파일 이동, ] / [ → hunk 이동 (main 의 hints: "j k file · ] [ hunk")
  { scope: "diff", key: "j", action: { type: "stepFile", delta: 1 } },
  { scope: "diff", key: "ArrowDown", action: { type: "stepFile", delta: 1 } },
  { scope: "diff", key: "k", action: { type: "stepFile", delta: -1 } },
  { scope: "diff", key: "ArrowUp", action: { type: "stepFile", delta: -1 } },
  { scope: "diff", key: "]", action: { type: "stepHunk", delta: 1 } },
  { scope: "diff", key: "[", action: { type: "stepHunk", delta: -1 } },
  { scope: "diff", key: "/", action: { type: "openDiffSearch" } },
  { scope: "diff", key: "n", action: { type: "stepDiffMatch", delta: 1 } },
  { scope: "diff", key: "N", action: { type: "stepDiffMatch", delta: -1 } },
  { scope: "diff", key: "u", action: { type: "toggleDiffMode" } },
  { scope: "diff", key: "w", action: { type: "toggleWrap" } },
  { scope: "diff", key: "z", action: { type: "toggleExpand" } },
  { scope: "diff", key: "o", action: { type: "openEditorFile" } },
  { scope: "diff", key: "c", action: { type: "commentLine" } },
  { scope: "diff", key: "C", action: { type: "commentFile" } },
  { scope: "diff", key: "Escape", action: { type: "back" } },
  { scope: "diff", key: ",", action: { type: "openSheet", sheet: "settings" } },
  { scope: "diff", key: "t", action: { type: "cycleAppearance" } },

  // ── picker 스코프 ────────────────────────────────────────────────────────
  // 설정·브랜치 picker 가 열린 상태 — Esc 만 처리한다
  { scope: "picker", key: "Escape", action: { type: "back" } },
]

export interface KeyMods {
  readonly shift: boolean
  readonly ctrl: boolean
}

const NO_MODS: KeyMods = { shift: false, ctrl: false }

// 주어진 스코프+키+수정자로 Action 을 찾는다.
export function lookupKey(scope: KeyScope, key: string, mods: KeyMods = NO_MODS): Action | null {
  for (const b of KEYMAP) {
    if (b.scope !== scope || b.key !== key) continue
    if (b.requireShift !== undefined && b.requireShift !== mods.shift) continue
    if ((b.ctrl ?? false) !== mods.ctrl) continue
    return b.action
  }
  return null
}
