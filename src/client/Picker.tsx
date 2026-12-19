// 브랜치 선택 오버레이 — gg의 TUI picker를 웹 UI로 포팅
// ↑↓/Ctrl+P·N=이동, Space·클릭=토글, Enter=적용, Esc=취소, Ctrl+A=초기화, 그 외 입력은 fuzzy filter

import { For, Show } from "solid-js"
import type { PickerState } from "../shared/picker.ts"
import {
  filteredItems,
  isPickedAll,
  isPickedFocus,
  removeToken,
  togglePick,
  totalRows,
} from "../shared/picker.ts"

export interface PickerProps {
  state: PickerState
  onStateChange: (s: PickerState) => void
  onApply: (pickOrder: readonly string[]) => void
  onClose: () => void
}

export function Picker(props: PickerProps) {
  const p = () => props.state
  const items = () => filteredItems(p())
  const total = () => totalRows(p())
  const isAll = () => isPickedAll(p())
  const isFocus = () => isPickedFocus(p())

  function setCursor(n: number) {
    props.onStateChange({ ...p(), cursor: Math.max(0, Math.min(n, total() - 1)) })
  }

  // gg 의 space 동작: quick row 는 선택을 통째로 교체, 일반 항목은 @all 을 풀고 토글
  function toggleAt(cur: number) {
    if (cur === 0) {
      props.onStateChange({ ...p(), cursor: cur, selected: new Set(["@all"]), pickOrder: ["@all"] })
      return
    }
    if (cur === 1) {
      props.onStateChange({
        ...p(),
        cursor: cur,
        selected: new Set(["@main", "@current"]),
        pickOrder: ["@main", "@current"],
      })
      return
    }
    const item = items()[cur - 2]
    if (!item) return
    let next = { ...p(), cursor: cur }
    if (!next.selected.has(item.name) && next.selected.has("@all")) next = removeToken(next, "@all")
    props.onStateChange(togglePick(next, item.name))
  }

  // filter 는 실제 input 의 value 로 받는다 — keydown 의 e.key 로 조립하면 한글 IME 조합이 깨진다.
  // j/k 같은 문자는 branch 이름에 들어가므로 이동 키로 쓰지 않는다 (gg 도 ↑↓·Ctrl+P/N 만 쓴다)
  function handleKeyDown(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey
    let handled = true
    if (e.key === "Escape") props.onClose()
    else if (e.key === "Enter") props.onApply(p().pickOrder)
    else if (e.key === "ArrowUp" || (ctrl && e.key === "p")) setCursor(p().cursor - 1)
    else if (e.key === "ArrowDown" || (ctrl && e.key === "n")) setCursor(p().cursor + 1)
    else if (e.key === " ") toggleAt(p().cursor)
    else if (ctrl && e.key === "a")
      props.onStateChange({ ...p(), selected: new Set(), pickOrder: [] })
    else handled = false
    if (handled) {
      e.preventDefault()
      // 전역 그래프 키 핸들러(b, f, j, k …)까지 올라가지 않게 막는다
      e.stopPropagation()
    }
  }

  return (
    <dialog
      open
      style={{
        position: "fixed",
        inset: 0,
        margin: 0,
        padding: 0,
        background: "rgba(0,0,0,0.6)",
        width: "100vw",
        height: "100vh",
        "max-width": "unset",
        "max-height": "unset",
        border: "none",
        display: "flex",
        "align-items": "center",
        "justify-content": "center",
        "z-index": "100",
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <div
        style={{
          background: "#1c2128",
          border: "1px solid #444c56",
          "border-radius": "8px",
          padding: "16px",
          "min-width": "380px",
          "max-width": "520px",
          "max-height": "80vh",
          display: "flex",
          "flex-direction": "column",
          gap: "8px",
        }}
      >
        {/* 제목 + 필터 */}
        <div
          style={{
            color: "#8be9fd",
            "font-weight": "700",
            "font-size": "14px",
            "margin-bottom": "4px",
          }}
        >
          Branch Picker
        </div>
        <div
          style={{
            display: "flex",
            "align-items": "center",
            gap: "6px",
            "font-family": "monospace",
            "font-size": "13px",
            color: "#8b949e",
            "border-bottom": "1px solid #30363d",
            "padding-bottom": "6px",
          }}
        >
          <span>/</span>
          <input
            ref={(el) => queueMicrotask(() => el.focus())}
            value={p().query}
            onInput={(e) =>
              props.onStateChange({ ...p(), query: e.currentTarget.value, cursor: 0 })
            }
            onKeyDown={handleKeyDown}
            spellcheck={false}
            autocomplete="off"
            aria-label="브랜치 필터"
            style={{
              flex: "1",
              background: "transparent",
              border: "none",
              outline: "none",
              color: "#c9d1d9",
              font: "inherit",
            }}
          />
        </div>

        {/* 목록 */}
        <div
          style={{
            "overflow-y": "auto",
            "max-height": "50vh",
            display: "flex",
            "flex-direction": "column",
            gap: "2px",
          }}
        >
          {/* All 퀵 로우 */}
          <PickerRow
            label="✦ All  (@all)"
            checked={isAll()}
            selected={p().cursor === 0}
            isQuick
            onClick={() => toggleAt(0)}
          />
          {/* Focus 퀵 로우 */}
          <PickerRow
            label="✦ Focus  (@main, @current)"
            checked={isFocus()}
            selected={p().cursor === 1}
            isQuick
            onClick={() => toggleAt(1)}
          />
          {/* 일반 항목 */}
          <Show when={p().items.length === 0}>
            <span style={{ color: "#6e7681", "font-size": "12px", padding: "4px 8px" }}>
              Loading…
            </span>
          </Show>
          <Show when={p().items.length > 0 && items().length === 0 && p().query !== ""}>
            <span style={{ color: "#6e7681", "font-size": "12px", padding: "4px 8px" }}>
              일치하는 브랜치 없음
            </span>
          </Show>
          <For each={items()}>
            {(item, idx) => (
              <PickerRow
                label={item.displayName}
                checked={p().selected.has(item.name)}
                selected={p().cursor === 2 + idx()}
                isLocal={item.isLocal}
                onClick={() => toggleAt(2 + idx())}
              />
            )}
          </For>
        </div>

        {/* 하단 힌트 */}
        <div
          style={{
            "border-top": "1px solid #30363d",
            "padding-top": "6px",
            "font-size": "11px",
            color: "#6e7681",
            display: "flex",
            "justify-content": "space-between",
          }}
        >
          <span>
            <Show when={p().pickOrder.length > 0}>{`${p().pickOrder.length}개 선택됨 · `}</Show>
          </span>
          <span>Space:토글 · Enter:적용 · Ctrl+A:초기화 · Esc:취소</span>
        </div>
      </div>
    </dialog>
  )
}

function PickerRow(props: {
  label: string
  checked: boolean
  selected: boolean
  isQuick?: boolean
  isLocal?: boolean
  onClick: () => void
}) {
  return (
    // 키보드 조작은 filter input 이 맡으므로 row 는 마우스 대체 수단이다.
    // mousedown 기본 동작을 막아 클릭해도 input focus 가 유지되게 한다
    // biome-ignore lint/a11y/useKeyWithClickEvents: 키 입력은 filter input 의 handleKeyDown 이 처리
    <div
      role="option"
      aria-selected={props.checked ? "true" : "false"}
      tabindex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
      style={{
        display: "flex",
        "align-items": "center",
        gap: "8px",
        padding: "3px 8px",
        "border-radius": "4px",
        "background-color": props.selected ? "#2d333b" : "transparent",
        "font-size": "13px",
        "font-family": "monospace",
        "white-space": "nowrap",
        cursor: "pointer",
      }}
    >
      <span style={{ color: "#6e7681", width: "14px", "flex-shrink": "0" }}>
        {props.selected ? "▸" : " "}
      </span>
      <span
        style={{
          color: props.checked ? "#50fa7b" : "#6e7681",
          "flex-shrink": "0",
        }}
      >
        {props.checked ? "[x]" : "[ ]"}
      </span>
      <span
        style={{
          color: props.isQuick ? "#8be9fd" : props.isLocal ? "#79c0ff" : "#8b949e",
        }}
      >
        {props.label}
      </span>
    </div>
  )
}
