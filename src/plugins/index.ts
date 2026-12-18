import type { Effect } from "effect"

// 리뷰 타겟 — 클립보드, 파일, 외부 에이전트 등
export interface ReviewTarget {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly group?: string
}

// 리뷰 메시지 전송 실패
export class ReviewSendError extends Error {
  readonly _tag = "ReviewSendError"
  constructor(
    readonly targetId: string,
    readonly reason: string,
  ) {
    super(`리뷰 전송 실패 (${targetId}): ${reason}`)
  }
}

// 리뷰 타겟 프로바이더 — 사용 가능한 타겟을 나열하고 메시지를 전송한다
export interface ReviewTargetProvider {
  readonly targets: () => Effect.Effect<ReadonlyArray<ReviewTarget>>
  readonly send: (targetId: string, message: string) => Effect.Effect<void, ReviewSendError>
}

// 플러그인의 최상위 인터페이스 — name은 필수, 나머지는 선택
export interface Plugin {
  readonly name: string
  readonly reviewTargets?: ReviewTargetProvider
}
