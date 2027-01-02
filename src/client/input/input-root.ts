// 전역 입력 루트 — click·pointer*·keydown 을 #app 에서 위임받아 dispatch 로 연결한다.
// 규칙(input-design.md):
//   1. 활성화는 항상 click. 탭이 click 으로 오므로 별도 touch 핸들러 불필요.
//   2. 제스처는 data-gesture 속성을 가진 영역 안에서만 인식한다.
//   3. 성공한 제스처 뒤에 오는 click 한 번을 캡처 단계에서 삼킨다.
//   4. input·textarea·select·[contenteditable] 내부 이벤트는 keymap·gesture 를 건너뛴다.
//   5. 제스처는 pointerType 이 touch 또는 pen 일 때만 인식한다.
//   6. iOS 왼쪽 20px 에서 시작한 포인터는 무시한다 (Tern·OS 뒤로가기 스와이프).
//   7. swipe-x 영역(좁은 화면 하단 바)은 touch-action: none 이라 브라우저가 제스처를 가져가지 않는다.
//   8. preventDefault 는 Action 이 dispatch 되고 처리됐을 때만 호출한다.

import type { Action } from "./actions.ts"
import { parseAct } from "./actions.ts"
import { createClickGuard, createGestureTracker, LONG_PRESS_MS } from "./gesture.ts"
import { type KeyScope, lookupKey } from "./keymap.ts"

// Dispatcher 는 처리 여부를 boolean 으로 반환한다 — true 면 처리됨, false 면 핸들러 없음
export type Dispatcher = (action: Action) => boolean

export interface InputRootOptions {
  // 이 함수를 교체하면 앱 상태가 바뀔 때마다 dispatcher 를 갱신할 수 있다
  dispatch: () => Dispatcher
  // 현재 포커스 스코프 — keydown 라우팅에 쓴다
  // 포커스 상태는 앱 signal 이므로 함수로 주입한다
  getScope: () => KeyScope
  // 노-옵 touchstart 리스너: iOS 에서 :active 스타일이 동작하려면 필요하다
  enableActiveStyles?: boolean
}

export function attachInputRoot(root: HTMLElement, opts: InputRootOptions): () => void {
  const tracker = createGestureTracker()
  const clickGuard = createClickGuard()
  let longPressTimer: number | null = null
  let activeGestureEl: Element | null = null
  // gesture 를 시작한 pointerId — 다른 포인터의 이벤트를 걸러낸다
  let activePointerId: number | null = null

  // iOS 에서 :active CSS 를 즉시 적용하려면 touchstart 리스너가 존재해야 한다.
  // passive:true 로 등록해 스크롤 성능에 영향을 주지 않는다.
  function noopTouchStart() {}
  if (opts.enableActiveStyles !== false) {
    document.addEventListener("touchstart", noopTouchStart, { passive: true })
  }

  function clearLongPressTimer() {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  function isFormField(el: Element | null): boolean {
    if (!el) return false
    const tag = (el as HTMLElement).tagName
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      (el as HTMLElement).isContentEditable
    )
  }

  function gestureAncestor(el: Element | null): Element | null {
    let cur = el
    while (cur && cur !== root) {
      if (cur.hasAttribute("data-gesture")) return cur
      cur = cur.parentElement
    }
    return null
  }

  function actAncestor(el: Element | null): string | null {
    let cur = el
    while (cur && cur !== root) {
      const v = cur.getAttribute("data-act")
      if (v) return v
      cur = cur.parentElement
    }
    return null
  }

  // data-longpress-act 탐색 — 롱프레스 타이머에서만 쓴다; onClick 은 절대 읽지 않는다
  function longActAncestor(el: Element | null): string | null {
    let cur = el
    while (cur && cur !== root) {
      const v = cur.getAttribute("data-longpress-act")
      if (v) return v
      cur = cur.parentElement
    }
    return null
  }

  // ── click 위임 ────────────────────────────────────────────────────────────
  function onClickCapture(e: Event) {
    // 성공한 제스처 뒤의 click 을 삼킨다 — 롱프레스 후 row 열림 방지
    if (clickGuard.takeClick()) {
      e.stopPropagation()
      e.preventDefault()
    }
  }

  function onClick(e: Event) {
    const target = e.target as Element
    if (isFormField(target)) return
    const raw = actAncestor(target)
    if (!raw) return
    const action = parseAct(raw)
    if (!action) return
    // click 의 기본 동작(링크 이동 등)을 막을 필요 없음 — data-act 요소는 버튼이 기본
    opts.dispatch()(action)
  }

  // ── pointer 이벤트 — 제스처 인식 ─────────────────────────────────────────
  function onPointerDown(e: PointerEvent) {
    clearLongPressTimer()
    clickGuard.pointerDown()

    if (isFormField(e.target as Element)) return
    // 마우스 드래그는 텍스트 선택 — touch/pen 만 제스처로 인식한다
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return
    // iOS 왼쪽 20px: Tern/OS 뒤로가기 스와이프 영역 제외
    if (e.clientX <= 20) return

    // 멀티터치: 기존 gesture 진행 중 다른 손가락이 내려오면 gesture 를 취소한다
    if (activeGestureEl !== null && e.pointerId !== activePointerId) {
      tracker.cancel()
      activeGestureEl = null
      activePointerId = null
      return
    }

    const gestureEl = gestureAncestor(e.target as Element)
    if (!gestureEl) return
    activeGestureEl = gestureEl
    activePointerId = e.pointerId

    tracker.down({ x: e.clientX, y: e.clientY, t: e.timeStamp }, e.pointerType, e.pointerId)

    // 롱프레스: diff gutter(data-gesture="long-press") 에만 적용한다.
    // 코드 본문에서는 기본 텍스트 선택 동작이 유지된다.
    // data-longpress-act 만 읽는다 — 일반 click 위임은 이 속성을 모른다
    if (gestureEl.getAttribute("data-gesture") === "long-press") {
      longPressTimer = window.setTimeout(() => {
        if (tracker.isLongPress(performance.now())) {
          clickGuard.arm()
          const raw = longActAncestor(e.target as Element)
          const action = parseAct(raw)
          if (action) opts.dispatch()(action)
        }
      }, LONG_PRESS_MS)
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!activeGestureEl) return
    // 추적 중인 포인터가 아니면 무시한다
    if (e.pointerId !== activePointerId) return
    tracker.move({ x: e.clientX, y: e.clientY, t: e.timeStamp }, e.pointerId)
  }

  function onPointerUp(e: PointerEvent) {
    clearLongPressTimer()
    if (!activeGestureEl) return
    // 추적 중인 포인터가 아니면 무시한다
    if (e.pointerId !== activePointerId) return
    const gestureAttr = activeGestureEl.getAttribute("data-gesture")
    const result = tracker.up({ x: e.clientX, y: e.clientY, t: e.timeStamp }, e.pointerId)
    activeGestureEl = null
    activePointerId = null

    if (
      (result.kind === "swipe-left" || result.kind === "swipe-right") &&
      gestureAttr === "swipe-x"
    ) {
      clickGuard.arm()
      // 손가락이 왼쪽으로 가면 다음 파일 — 페이지를 넘기는 방향과 같다
      opts.dispatch()({ type: "stepFile", delta: result.kind === "swipe-left" ? 1 : -1 })
    }
    // tap / long-press 는 click 이 처리한다 (long-press 는 타이머가 먼저 처리)
  }

  function onPointerCancel() {
    clearLongPressTimer()
    tracker.cancel()
    activeGestureEl = null
    activePointerId = null
  }

  // ── keydown ───────────────────────────────────────────────────────────────
  // 아무것도 포커스되지 않으면 키 이벤트의 target 이 body 라 #app 으로 올라오지 않는다 —
  // 그래서 keydown 만은 root 가 아니라 window 에서 받는다.
  // isComposing: IME 조합 중 키 입력은 무시한다. Meta·Alt 조합은 브라우저·OS 단축키라 건드리지 않는다.
  // preventDefault 는 Action 이 dispatch 되고 처리됐을 때만 호출한다
  function onKeyDown(e: KeyboardEvent) {
    if (e.isComposing) return
    if (isFormField(e.target as Element)) return
    if (e.metaKey || e.altKey) return

    const action = lookupKey(opts.getScope(), e.key, { shift: e.shiftKey, ctrl: e.ctrlKey })
    if (!action) return

    const handled = opts.dispatch()(action)
    if (handled) e.preventDefault()
  }

  root.addEventListener("click", onClickCapture, { capture: true })
  root.addEventListener("click", onClick)
  window.addEventListener("keydown", onKeyDown)
  root.addEventListener("pointerdown", onPointerDown)
  root.addEventListener("pointermove", onPointerMove, { passive: true })
  root.addEventListener("pointerup", onPointerUp)
  root.addEventListener("pointercancel", onPointerCancel)

  return () => {
    root.removeEventListener("click", onClickCapture, { capture: true })
    root.removeEventListener("click", onClick)
    window.removeEventListener("keydown", onKeyDown)
    root.removeEventListener("pointerdown", onPointerDown)
    root.removeEventListener("pointermove", onPointerMove)
    root.removeEventListener("pointerup", onPointerUp)
    root.removeEventListener("pointercancel", onPointerCancel)
    if (opts.enableActiveStyles !== false) {
      document.removeEventListener("touchstart", noopTouchStart)
    }
    clearLongPressTimer()
  }
}
