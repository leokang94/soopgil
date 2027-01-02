// 단일 dispatch 허브 — 등록 역순(LIFO)으로 핸들러를 시도한다.
// 핸들러가 true 를 반환하면 처리됨; false 면 다음 핸들러로 넘긴다.
// 모든 핸들러가 false 를 반환하면 dispatch 는 false 를 반환한다.
//
// 설계 원칙: 각 핸들러는 자신이 소유하는 Action 타입에 대해 완전한 switch 를 갖고,
// 소유하지 않는 타입에 대해서는 false 를 반환한다. 소유 타입 중 처리 불가 상태면 true 를 반환한다
// (다음 핸들러가 다시 시도하게 하지 않는다 — 버그가 아니라 일시적 불활성이다).

import { createContext, useContext } from "solid-js"
import type { Action } from "./actions.ts"

export interface DispatchHub {
  dispatch(a: Action): boolean
  register(handler: (a: Action) => boolean): () => void
}

export function createDispatchHub(): DispatchHub {
  const handlers: Array<(a: Action) => boolean> = []
  return {
    dispatch(a) {
      for (let i = handlers.length - 1; i >= 0; i--) {
        if (handlers[i]!(a)) return true
      }
      return false
    },
    register(handler) {
      handlers.push(handler)
      // 가장 최근 등록(LIFO 우선순위)을 제거한다 — 동일 핸들러가 여러 번 등록된 경우 마지막 하나만 제거
      return () => {
        const i = handlers.lastIndexOf(handler)
        if (i >= 0) handlers.splice(i, 1)
      }
    },
  }
}
// SolidJS 2 컨텍스트 — Context 자체가 Provider 컴포넌트다.
// app-shell: <DispatchContext value={hub}>, 하위 컴포넌트: useDispatch()
export const DispatchContext = createContext<DispatchHub>()

export function useDispatch(): DispatchHub {
  return useContext(DispatchContext)
}
