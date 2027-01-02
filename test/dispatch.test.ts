import { describe, expect, test } from "bun:test"
import { createDispatchHub } from "../src/client/input/dispatch.ts"

describe("dispatch hub: LIFO 순서", () => {
  test("단일 핸들러 — 처리하면 true 반환", () => {
    const hub = createDispatchHub()
    hub.register(() => true)
    expect(hub.dispatch({ type: "back" })).toBe(true)
  })

  test("핸들러 없음 — false 반환", () => {
    const hub = createDispatchHub()
    expect(hub.dispatch({ type: "back" })).toBe(false)
  })

  test("LIFO: 나중에 등록한 핸들러가 먼저 실행된다", () => {
    const hub = createDispatchHub()
    const order: number[] = []
    hub.register(() => {
      order.push(1)
      return true
    })
    hub.register(() => {
      order.push(2)
      return true
    })
    hub.dispatch({ type: "back" })
    expect(order).toEqual([2]) // 2 가 먼저 처리하고 1 은 호출되지 않는다
  })

  test("fallthrough: 첫 핸들러가 false 를 반환하면 다음 핸들러로 넘어간다", () => {
    const hub = createDispatchHub()
    const order: number[] = []
    hub.register(() => {
      order.push(1)
      return true
    })
    hub.register(() => {
      order.push(2)
      return false // 처리 안 함
    })
    hub.dispatch({ type: "back" })
    expect(order).toEqual([2, 1]) // 2 → fall through → 1
  })

  test("모든 핸들러가 false 를 반환하면 dispatch 도 false 반환", () => {
    const hub = createDispatchHub()
    hub.register(() => false)
    hub.register(() => false)
    expect(hub.dispatch({ type: "back" })).toBe(false)
  })

  test("unregister: 제거 후 핸들러가 호출되지 않는다", () => {
    const hub = createDispatchHub()
    let called = false
    const unregister = hub.register(() => {
      called = true
      return true
    })
    unregister()
    hub.dispatch({ type: "back" })
    expect(called).toBe(false)
  })

  test("unregister: LIFO 로 마지막 등록만 제거한다 (같은 핸들러를 두 번 등록한 경우)", () => {
    const hub = createDispatchHub()
    let count = 0
    const handler = () => {
      count++
      return false
    }
    hub.register(handler)
    const unregister = hub.register(handler)
    unregister()
    hub.dispatch({ type: "back" })
    expect(count).toBe(1) // 첫 번째 등록만 남아 한 번 호출
  })

  test("핸들러 교체: 새 핸들러가 기존 핸들러를 가린다", () => {
    const hub = createDispatchHub()
    let first = false
    let second = false
    hub.register(() => {
      first = true
      return true
    })
    hub.register(() => {
      second = true
      return true
    })
    hub.dispatch({ type: "back" })
    expect(second).toBe(true)
    expect(first).toBe(false)
  })

  test("Action 값이 핸들러에 전달된다", () => {
    const hub = createDispatchHub()
    let received: unknown = null
    hub.register((a) => {
      received = a
      return true
    })
    hub.dispatch({ type: "moveCursor", delta: 1 })
    expect(received).toEqual({ type: "moveCursor", delta: 1 })
  })
})
