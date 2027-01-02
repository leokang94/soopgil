import { describe, expect, test } from "bun:test"
import {
  createClickGuard,
  createGestureTracker,
  EDGE_IGNORE_X,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP,
  SWIPE_MIN_X,
  SWIPE_RATIO,
} from "../src/client/input/gesture.ts"

// 간단한 포인터 샘플 헬퍼
function sample(x: number, y: number, t: number) {
  return { x, y, t }
}

describe("gesture: tap", () => {
  test("짧은 탭은 tap 을 반환한다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    g.move(sample(101, 201, 50))
    const r = g.up(sample(101, 201, 100))
    expect(r.kind).toBe("tap")
  })

  test("mouse 는 tap 을 반환한다 (제스처 없음)", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "mouse")
    const r = g.up(sample(200, 200, 100))
    // mouse 는 제스처 인식 안 함 → tap
    expect(r.kind).toBe("tap")
  })
})

describe("gesture: swipe", () => {
  test(`수평 ${SWIPE_MIN_X}px 이상·수직 비율 ${SWIPE_RATIO}× → swipe-left`, () => {
    const g = createGestureTracker()
    g.down(sample(200, 300, 0), "touch")
    g.move(sample(130, 303, 100))
    const r = g.up(sample(100, 305, 150))
    expect(r.kind).toBe("swipe-left")
    expect(r.dx).toBeLessThan(0)
  })

  test("오른쪽 swipe → swipe-right", () => {
    const g = createGestureTracker()
    g.down(sample(100, 300, 0), "touch")
    const r = g.up(sample(180, 303, 150))
    expect(r.kind).toBe("swipe-right")
  })

  test(`정확히 ${SWIPE_MIN_X}px 수평: swipe`, () => {
    const g = createGestureTracker()
    g.down(sample(200, 300, 0), "touch")
    const r = g.up(sample(200 - SWIPE_MIN_X, 301, 100))
    expect(r.kind).toBe("swipe-left")
  })

  test(`${SWIPE_MIN_X - 1}px 수평: swipe 아님`, () => {
    const g = createGestureTracker()
    g.down(sample(200, 300, 0), "touch")
    const r = g.up(sample(200 - (SWIPE_MIN_X - 1), 301, 100))
    // 거리가 모자라면 tap
    expect(r.kind).toBe("tap")
  })

  test("수직 이동이 수평보다 크면 swipe 아님", () => {
    // absDx=80 absDy=50 → ratio 1.6 < 2 → not swipe
    const g = createGestureTracker()
    g.down(sample(200, 300, 0), "touch")
    const r = g.up(sample(120, 350, 200))
    expect(r.kind).toBe("tap")
  })

  test("대각선이 정확히 비율 경계: swipe", () => {
    // absDx=60, absDy=30 → ratio=2 → swipe
    const g = createGestureTracker()
    g.down(sample(200, 300, 0), "touch")
    const r = g.up(sample(140, 270, 200))
    expect(r.kind).toBe("swipe-left")
  })
})

describe("gesture: long-press", () => {
  test(`${LONG_PRESS_MS}ms 이상 + slop 이하: long-press`, () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    // 움직임 없음
    const r = g.up(sample(103, 202, LONG_PRESS_MS))
    expect(r.kind).toBe("long-press")
  })

  test(`${LONG_PRESS_MS - 1}ms: long-press 아님`, () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    const r = g.up(sample(100, 200, LONG_PRESS_MS - 1))
    expect(r.kind).toBe("tap")
  })

  test(`slop ${LONG_PRESS_SLOP}px 초과: long-press 아님`, () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    // 수평으로 slop 초과
    const r = g.up(sample(100 + LONG_PRESS_SLOP + 1, 200, LONG_PRESS_MS))
    // slop 초과지만 swipe 거리 미만 → tap
    expect(r.kind).toBe("tap")
  })

  test("isLongPress: 타이머 만료 전 false", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    expect(g.isLongPress(LONG_PRESS_MS - 1)).toBe(false)
  })

  test("isLongPress: 타이머 만료 후 + slop 이내 → true", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    g.move(sample(103, 202, 200))
    expect(g.isLongPress(LONG_PRESS_MS + 10)).toBe(true)
  })

  test("isLongPress: 움직임 과다 → false", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    g.move(sample(120, 200, 100)) // 20px 이동 > slop
    expect(g.isLongPress(LONG_PRESS_MS + 10)).toBe(false)
  })
})

describe("gesture: cancel", () => {
  test("cancel 은 none 을 반환한다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    g.move(sample(130, 200, 100))
    const r = g.cancel()
    expect(r.kind).toBe("none")
  })

  test("cancel 후 up 은 none 을 반환한다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    g.cancel()
    // cancel 후 tracker 가 리셋됐으므로 up 에 start 없음
    const r = g.up(sample(200, 200, 500))
    expect(r.kind).toBe("none")
  })
})

describe("gesture: iOS 왼쪽 엣지 무시", () => {
  test(`x <= ${EDGE_IGNORE_X}px 에서 시작하면 none`, () => {
    const g = createGestureTracker()
    g.down(sample(EDGE_IGNORE_X, 300, 0), "touch")
    // 큰 수평 이동 → 일반이면 swipe 지만 엣지 때문에 none
    const r = g.up(sample(EDGE_IGNORE_X + 80, 301, 200))
    expect(r.kind).toBe("none")
  })

  test(`x = ${EDGE_IGNORE_X + 1}px 에서 시작: 정상 인식`, () => {
    const g = createGestureTracker()
    g.down(sample(EDGE_IGNORE_X + 1, 300, 0), "touch")
    const r = g.up(sample(EDGE_IGNORE_X + 1 + SWIPE_MIN_X, 301, 200))
    expect(r.kind).toBe("swipe-right")
  })
})

describe("createClickGuard — 제스처 뒤 click 삼키기", () => {
  test("long-press 뒤 손을 떼며 오는 click 하나만 삼킨다", () => {
    const g = createClickGuard()
    g.arm()
    expect(g.takeClick()).toBe(true)
    expect(g.takeClick()).toBe(false)
  })

  test("swipe 뒤에는 click 이 오지 않으므로, 다음 탭을 시작하면 그 탭은 살린다", () => {
    const g = createClickGuard()
    g.arm()
    g.pointerDown()
    expect(g.takeClick()).toBe(false)
  })
})

describe("gesture: 멀티터치 pointerId 추적", () => {
  test("두 번째 손가락 down: 기존 gesture 를 cancelled 로 표시해 up 이 none 을 반환한다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch", 1)
    // 두 번째 손가락이 내려옴
    g.down(sample(300, 200, 50), "touch", 2)
    // 첫 손가락이 올라옴 — swipe 거리지만 취소됐으므로 none
    const r = g.up(sample(100 + SWIPE_MIN_X + 10, 200, 300), 1)
    expect(r.kind).toBe("none")
  })

  test("같은 pointerId 의 down 은 gesture 를 취소하지 않는다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch", 1)
    // 같은 pointerId 로 다시 down (재클릭)
    g.down(sample(100, 200, 10), "touch", 1)
    const r = g.up(sample(100 + SWIPE_MIN_X + 10, 200, 200), 1)
    expect(r.kind).toBe("swipe-right")
  })

  test("다른 pointerId 의 up 은 무시한다 — gesture 는 첫 손가락 up 에서만 판정된다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch", 1)
    // 두 번째 손가락이 먼저 올라와도 gesture 에 영향 없음
    const r1 = g.up(sample(300, 200, 100), 2)
    expect(r1.kind).toBe("none")
    // 첫 손가락이 올라오면 정상 판정
    const r2 = g.up(sample(100 + SWIPE_MIN_X + 10, 200, 200), 1)
    expect(r2.kind).toBe("swipe-right")
  })

  test("pointerId 없이 두 번째 down: 하위 호환 — 취소하지 않는다", () => {
    const g = createGestureTracker()
    g.down(sample(100, 200, 0), "touch")
    // pointerId 없이 다시 down — 기존 코드처럼 동작
    g.down(sample(300, 200, 100), "touch")
    // up 은 last start 기준으로 판정 (두 번째 down 이 start 를 덮어씀)
    const r = g.up(sample(300, 200, 500))
    expect(r.kind).toBe("tap") // slop 이하, 단거리
  })
})
