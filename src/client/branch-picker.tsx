// 브랜치 선택 오버레이 — GUI 팝오버 (헤더·필터·세그먼트·목록·푸터)
// 커서 의미: 0=All, 1=Focus, 2+=filteredItems() 인덱스 (기존과 동일)
// ↑↓/Ctrl+P·N=이동, Space·클릭=토글, Enter=적용, Esc=취소, Ctrl+A=초기화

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

  // filteredItems() 절대 인덱스를 유지한 채 로컬/리모트로 분리 — cursor = 2 + idx 매핑 보존
  const localItems = () =>
    items()
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.isLocal)
  const remoteItems = () =>
    items()
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !item.isLocal)

  return (
    <dialog
      open
      class="picker-scrim"
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <div class="picker-panel elevated pop-in">
        {/* 헤더: 제목 + 닫기 버튼 */}
        <div class="picker-header">
          <span class="picker-title">Branches</span>
          <button
            type="button"
            class="btn btn-quiet picker-close-btn"
            aria-label="Close branch picker"
            onMouseDown={(e) => e.preventDefault()}
            onClick={props.onClose}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <line x1="1.5" y1="1.5" x2="10.5" y2="10.5" />
              <line x1="10.5" y1="1.5" x2="1.5" y2="10.5" />
            </svg>
          </button>
        </div>

        {/* 필터 — .field 래퍼 + 돋보기 아이콘 + input */}
        <div class="picker-filter field">
          <svg
            class="picker-filter-icon"
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="6" cy="6" r="3.75" />
            <line x1="9" y1="9" x2="12" y2="12" />
          </svg>
          <input
            ref={(el) => queueMicrotask(() => el.focus())}
            value={p().query}
            onInput={(e) =>
              props.onStateChange({ ...p(), query: e.currentTarget.value, cursor: 0 })
            }
            onKeyDown={handleKeyDown}
            spellcheck={false}
            autocomplete="off"
            placeholder="Filter branches"
            aria-label="Filter branches"
            class="picker-filter-input"
          />
        </div>

        {/* 빠른 선택 세그먼트 컨트롤 — cursor=0/1 일 때 accent 아웃라인으로 키보드 포커스 표시 */}
        <div class="picker-quick">
          <button
            type="button"
            class={`picker-quick-btn${isAll() ? " picker-quick-active" : ""}${p().cursor === 0 ? " picker-quick-cursor" : ""}`}
            aria-pressed={isAll() ? "true" : "false"}
            title="@all — show all branches"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleAt(0)}
          >
            All
          </button>
          <button
            type="button"
            class={`picker-quick-btn${isFocus() ? " picker-quick-active" : ""}${p().cursor === 1 ? " picker-quick-cursor" : ""}`}
            aria-pressed={isFocus() ? "true" : "false"}
            title="@main + @current"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleAt(1)}
          >
            Focus
          </button>
        </div>

        {/* 목록 — Local/Remote 그룹 헤더 */}
        <div class="picker-list" role="listbox" aria-multiselectable="true" aria-label="Branches">
          <Show when={p().items.length === 0}>
            <span class="picker-hint">Loading…</span>
          </Show>
          <Show when={p().items.length > 0 && items().length === 0 && p().query !== ""}>
            <span class="picker-hint">No matching branches</span>
          </Show>

          <Show when={localItems().length > 0}>
            <div class="picker-group-header" aria-hidden="true">
              Local
            </div>
            <For each={localItems()}>
              {({ item, idx }) => (
                <PickerRow
                  label={item.displayName}
                  checked={p().selected.has(item.name)}
                  selected={p().cursor === 2 + idx}
                  onClick={() => toggleAt(2 + idx)}
                />
              )}
            </For>
          </Show>

          <Show when={remoteItems().length > 0}>
            <div class="picker-group-header" aria-hidden="true">
              Remote
            </div>
            <For each={remoteItems()}>
              {({ item, idx }) => (
                <PickerRow
                  label={item.displayName}
                  checked={p().selected.has(item.name)}
                  selected={p().cursor === 2 + idx}
                  onClick={() => toggleAt(2 + idx)}
                />
              )}
            </For>
          </Show>
        </div>

        {/* 푸터: 선택 카운트 + 단축키 힌트 + Cancel/Apply */}
        <div class="picker-footer">
          <span class="picker-count num">
            <Show when={p().pickOrder.length > 0}>{p().pickOrder.length} selected</Show>
          </span>
          <span class="picker-footer-right">
            <span class="picker-kbd-hints">
              <kbd>Space</kbd> toggle
              <kbd>↵</kbd> apply
              <kbd>Esc</kbd> cancel
            </span>
            <button
              type="button"
              class="btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={props.onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => props.onApply(p().pickOrder)}
            >
              Apply
            </button>
          </span>
        </div>
      </div>
    </dialog>
  )
}

function PickerRow(props: {
  label: string
  checked: boolean
  selected: boolean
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
      class={props.selected ? "picker-row picker-row-selected" : "picker-row"}
    >
      {/* 그린 체크박스 — data-checked 속성으로 CSS 가 상태 표시 */}
      <span class="picker-checkbox" data-checked={props.checked ? "true" : "false"} />
      <span class="picker-row-label mono">{props.label}</span>
    </div>
  )
}
