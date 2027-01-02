// 순수 제스처 인식기 — 포인터 샘플을 받아 제스처 종류를 반환한다.
// 시간 주입을 지원해 테스트에서 결정적으로 동작한다.

export type GestureKind = "tap" | "long-press" | "swipe-left" | "swipe-right" | "none"

export interface PointerSample {
  readonly x: number
  readonly y: number
  readonly t: number // 밀리초 단위 타임스탬프
}

export interface GestureResult {
  readonly kind: GestureKind
  // swipe 일 때 총 이동 거리(px)
  readonly dx?: number
  readonly dy?: number
}

// 제스처 임계값 — 변경 시 테스트도 함께 수정한다
export const SWIPE_MIN_X = 60 // 수평 이동 최소 거리 (px)
export const SWIPE_RATIO = 2 // 수평/수직 비율 — 이 이상이어야 swipe 로 인정
export const LONG_PRESS_MS = 450 // 롱프레스 최소 유지 시간 (ms)
export const LONG_PRESS_SLOP = 10 // 롱프레스 허용 이동 거리 (px)
export const EDGE_IGNORE_X = 20 // iOS 뒤로가기 스와이프 제외 영역 (px)

export interface GestureTracker {
  // 포인터 다운 — 초기 샘플을 기록한다. pointerId 가 있으면 멀티터치 감지에 사용한다
  down(sample: PointerSample, pointerType: string, pointerId?: number): void
  // 포인터 이동 — 샘플을 추가한다. pointerId 가 다르면 무시한다
  move(sample: PointerSample, pointerId?: number): void
  // 포인터 업 — 최종 제스처를 판정해 반환한다. pointerId 가 다르면 none 을 반환한다
  up(sample: PointerSample, pointerId?: number): GestureResult
  // 포인터 캔슬 — 브라우저가 스크롤 등으로 제스처를 가져갔다 → none 으로 취소
  cancel(): GestureResult
  // 롱프레스 타이머 만료 여부를 외부에서 주입받아 판정한다
  isLongPress(nowMs: number): boolean
}

export function createGestureTracker(): GestureTracker {
  let start: PointerSample | null = null
  let latest: PointerSample | null = null
  let pointerType = ""
  let cancelled = false
  let activePointerId: number | null = null

  function reset() {
    start = null
    latest = null
    pointerType = ""
    cancelled = false
    activePointerId = null
  }

  return {
    down(sample, pt, pointerId) {
      // 기존 gesture 진행 중 다른 손가락이 내려오면 멀티터치 — cancelled 로 표시
      if (
        start !== null &&
        pointerId !== undefined &&
        activePointerId !== null &&
        pointerId !== activePointerId
      ) {
        cancelled = true
        return
      }
      // iOS·Tern 뒤로가기 스와이프 영역은 무시한다
      if (pt === "touch" && sample.x <= EDGE_IGNORE_X) {
        cancelled = true
        start = sample
        latest = sample
        pointerType = pt
        if (pointerId !== undefined) activePointerId = pointerId
        return
      }
      start = sample
      latest = sample
      pointerType = pt
      cancelled = false
      if (pointerId !== undefined) activePointerId = pointerId
    },
    move(sample, pointerId) {
      // 추적 중인 포인터가 아니면 무시한다
      if (pointerId !== undefined && activePointerId !== null && pointerId !== activePointerId)
        return
      latest = sample
    },
    up(sample, pointerId): GestureResult {
      // 추적 중인 포인터가 아니면 무시한다
      if (pointerId !== undefined && activePointerId !== null && pointerId !== activePointerId) {
        return { kind: "none" }
      }
      latest = sample
      if (!start) return { kind: "none" }
      if (cancelled) {
        reset()
        return { kind: "none" }
      }
      // 마우스·펜이 아닌 경우에만 제스처 인식 (터치 전용)
      if (pointerType !== "touch" && pointerType !== "pen") {
        reset()
        return { kind: "tap" }
      }

      const dx = sample.x - start.x
      const dy = sample.y - start.y
      const absDx = Math.abs(dx)
      const absDy = Math.abs(dy)
      const dt = sample.t - start.t

      // 롱프레스: 움직임이 slop 이하이고 시간이 기준 이상
      if (absDx <= LONG_PRESS_SLOP && absDy <= LONG_PRESS_SLOP && dt >= LONG_PRESS_MS) {
        reset()
        return { kind: "long-press", dx, dy }
      }

      // 스와이프: 수평 이동이 기준 이상이고 수직보다 2배 이상 커야 한다
      if (absDx >= SWIPE_MIN_X && absDx >= absDy * SWIPE_RATIO) {
        const kind = dx > 0 ? "swipe-right" : "swipe-left"
        reset()
        return { kind, dx, dy }
      }

      reset()
      return { kind: "tap" }
    },
    cancel(): GestureResult {
      reset()
      return { kind: "none" }
    },
    isLongPress(nowMs: number): boolean {
      if (!start || cancelled) return false
      if (pointerType !== "touch" && pointerType !== "pen") return false
      const cur = latest ?? start
      const absDx = Math.abs(cur.x - start.x)
      const absDy = Math.abs(cur.y - start.y)
      return (
        absDx <= LONG_PRESS_SLOP && absDy <= LONG_PRESS_SLOP && nowMs - start.t >= LONG_PRESS_MS
      )
    },
  }
}

// 제스처 뒤 click 한 번 삼키기 — long-press 는 손을 떼면 click 이 따라오지만 swipe 는 따라오지 않는다.
// 그래서 다음 포인터가 눌리면 무장을 푼다. 그러지 않으면 swipe 뒤의 첫 탭이 먹힌다.
export interface ClickGuard {
  arm(): void
  pointerDown(): void
  // click 이 오면 한 번만 true — 그 click 을 삼킨다
  takeClick(): boolean
}

export function createClickGuard(): ClickGuard {
  let armed = false
  return {
    arm() {
      armed = true
    },
    pointerDown() {
      armed = false
    },
    takeClick() {
      const was = armed
      armed = false
      return was
    },
  }
}
