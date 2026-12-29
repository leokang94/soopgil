// chip 모델 — ref 열·commit detail·좁은 화면 인라인이 공유하는 순수 함수
// snapshot.ts 가 같은 커밋의 origin/<name> ref 를 제거하고 branch 에 synced: true 를 남긴다.
// 따라서 synced 브랜치의 remoteNames 는 origin/<name> 으로 추론한다.

import type { Ref } from "./schemas.ts"

export type ChipDef =
  | { kind: "head"; name: string; hasRemote: boolean; remoteNames: string[] }
  | { kind: "branch"; name: string; hasRemote: boolean; remoteNames: string[] }
  | { kind: "tag"; name: string }
  | { kind: "remote"; shortName: string; fullName: string }

export function buildChips(refs: readonly Ref[]): ChipDef[] {
  const localNames = new Set(refs.filter((r) => r.type === "branch").map((r) => r.name))
  const pairedRemotes = new Set<string>()
  // 로컬 → 실제로 존재하는 paired remote 이름 목록
  const localToRemotes = new Map<string, string[]>()

  for (const r of refs) {
    if (r.type !== "remote") continue
    // "origin/main" → "main", "upstream/feature/x" → "feature/x"
    const loc = r.name.split("/").slice(1).join("/")
    if (localNames.has(loc)) {
      pairedRemotes.add(r.name)
      const list = localToRemotes.get(loc)
      if (list) list.push(r.name)
      else localToRemotes.set(loc, [r.name])
    }
  }

  // current branch chip 으로 대체할 수 있으면 HEAD ref 는 중복이다
  const hasCurrent = refs.some((r) => r.type === "branch" && r.current)

  const chips: ChipDef[] = []
  for (const r of refs) {
    if (r.type === "head") {
      // detached HEAD: branch chip 이 없을 때만 chip 생성
      if (!hasCurrent) chips.push({ kind: "head", name: r.name, hasRemote: false, remoteNames: [] })
      continue
    }
    if (r.type === "branch") {
      // snapshot 이 미리 제거한 원격 ref 는 synced 플래그로 복원한다
      const inferredRemote = r.synced === true ? [`origin/${r.name}`] : []
      const pairedList = localToRemotes.get(r.name) ?? []
      const remoteNames = [
        ...inferredRemote,
        ...pairedList.filter((n) => !inferredRemote.includes(n)),
      ]
      const hasRemote = remoteNames.length > 0
      chips.push({ kind: r.current ? "head" : "branch", name: r.name, hasRemote, remoteNames })
      continue
    }
    if (r.type === "tag") {
      chips.push({ kind: "tag", name: r.name })
      continue
    }
    // remote
    if (pairedRemotes.has(r.name)) continue
    // origin/HEAD 같은 2-segment symref 만 숨긴다 — origin/feature/HEAD 는 유지
    if (r.name.split("/").length === 2 && r.name.endsWith("/HEAD")) continue
    chips.push({
      kind: "remote",
      shortName: r.name.split("/").slice(1).join("/") || r.name,
      fullName: r.name,
    })
  }
  return chips
}
