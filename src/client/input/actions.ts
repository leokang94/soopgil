// 앱의 모든 사용자 의도를 하나의 닫힌 유니온으로 표현한다.
// 탭·클릭·키보드·스와이프·롱프레스가 모두 같은 Action 을 만들어 dispatch 로 간다.

export type Action =
  | { type: "openCommit"; rev: string } // 그래프 행 클릭 — rev 명시
  | { type: "openSelected" } // Enter — 포커스 항목 열기, 핸들러가 대상을 결정
  | { type: "moveCursor"; delta: 1 | -1 } // j/k — 목록 커서 이동
  | { type: "openFile"; file: string } // 파일 선택 (ID)
  | { type: "stepFile"; delta: 1 | -1 } // 파일 간 이동 — 스와이프·‹›·j/k (diff 스코프)
  | { type: "stepHunk"; delta: 1 | -1 } // hunk 간 이동 — ] / [
  | { type: "back" } // 뒤로 — Esc·‹·✕
  | { type: "lineAction"; file: string; line: number; side: "old" | "new" } // 롱프레스·c
  | { type: "stage"; path: string; group: string }
  | { type: "unstage"; path: string; group: string }
  | { type: "discard"; path: string; group: string }
  | { type: "copy"; text: string; label?: string } // label 이 있으면 toast 에 쓴다
  | { type: "openSheet"; sheet: "files" | "review" | "branches" | "settings" }
  | { type: "openDiffSearch" } // diff 내 / 검색 열기
  | { type: "stepDiffMatch"; delta: 1 | -1 } // diff 검색 결과 이동 n/N
  | { type: "toggleDiffMode" } // unified ↔ split 전환 (u)
  | { type: "toggleExpand" } // diff pane 확장 토글 (z)
  | { type: "openEditorFile" } // 편집기에서 파일 열기 (o)
  | { type: "commentLine" } // 줄 comment 열기 (c)
  | { type: "commentFile" } // 파일 comment 열기 (C)
  | { type: "cycleAppearance" } // 테마 순환 (t)
  | { type: "focusToggle" } // 브랜치 포커스 토글 (f)
  | { type: "openSearch" } // 그래프 검색 포커스 (/)
  | { type: "stepSearchMatch"; delta: 1 | -1 } // 그래프 검색 결과 이동 (n/N)
  | { type: "cursorFirst" } // 첫 커밋으로 (g)
  | { type: "cursorLast" } // 마지막 커밋으로 (G)
  | { type: "copySearchMatch" } // 확정한 검색의 현재 매치 값 복사 (Ctrl+Y)
  | { type: "toggleWrap" } // 긴 줄 줄 바꿈 켜고 끄기 (w)

// data-act 값은 JSON — act() 만이 만들고 parseAct() 만이 읽는다.
// 요소가 의도를 선언하고, 핸들러가 parseAct 로 읽어 dispatch 에 넘긴다.
export function act(action: Action): { "data-act": string } {
  return { "data-act": JSON.stringify(action) }
}

// data-longpress-act 값은 JSON — longAct() 만이 만들고 input-root 가 롱프레스 타이머에서만 읽는다.
// 일반 click 위임(onClick)은 이 속성을 읽지 않으므로 클릭으로는 액션이 발동하지 않는다.
export function longAct(action: Action): { "data-longpress-act": string } {
  return { "data-longpress-act": JSON.stringify(action) }
}

// data-act 문자열을 Action 으로 파싱한다. 알 수 없는 타입이면 null 을 반환한다.
export function parseAct(raw: string | null | undefined): Action | null {
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as unknown
    if (typeof obj !== "object" || obj === null || !("type" in obj)) return null
    const a = obj as { type: unknown }
    // 알려진 type 인지 확인한다 — 런타임에 들어온 값이므로 최소한의 검증만 한다
    switch (a.type) {
      case "openCommit":
      case "openSelected":
      case "moveCursor":
      case "openFile":
      case "stepFile":
      case "stepHunk":
      case "back":
      case "lineAction":
      case "stage":
      case "unstage":
      case "discard":
      case "copy":
      case "openSheet":
      case "openDiffSearch":
      case "stepDiffMatch":
      case "toggleDiffMode":
      case "toggleExpand":
      case "openEditorFile":
      case "commentLine":
      case "commentFile":
      case "cycleAppearance":
      case "focusToggle":
      case "openSearch":
      case "stepSearchMatch":
      case "cursorFirst":
      case "cursorLast":
      case "copySearchMatch":
      case "toggleWrap":
        return obj as Action
      default:
        return null
    }
  } catch {
    return null
  }
}
