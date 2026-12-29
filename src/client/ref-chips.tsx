// ref chip — graph 의 ref 열·좁은 화면 인라인 chip·commit detail 이 같은 모양을 쓴다.
// 로컬 branch 와 짝 remote(origin/main ↔ main)는 한 chip 으로 합치고 globe 로 표시한다

import { For } from "solid-js"
import type { Ref } from "../shared/schemas.ts"

// ── 아이콘 (인라인 SVG, 12×12 viewBox, currentColor) ──────────────────────────

function IconCheck() {
  return (
    <svg
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <polyline points="2,6.5 5,9.5 10,3" />
    </svg>
  )
}

function IconBranch() {
  return (
    <svg
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <line x1="4" y1="10" x2="4" y2="2" />
      <circle cx="4" cy="10" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="4" cy="2" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="2.5" r="1.5" fill="currentColor" stroke="none" />
      <path d="M4 5.5 Q6 5 8.5 4" />
    </svg>
  )
}

function IconGlobe() {
  return (
    <svg
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <circle cx="6" cy="6" r="4.5" />
      <ellipse cx="6" cy="6" rx="2" ry="4.5" />
      <line x1="1.5" y1="6" x2="10.5" y2="6" />
    </svg>
  )
}

function IconTag() {
  return (
    <svg
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M2 2 h4 l4 4 -4 4 H2 Z" />
      <circle cx="4.5" cy="6" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconCopy() {
  return (
    <svg
      viewBox="0 0 12 12"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      stroke-width="1.2"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
      <path d="M8 4 V2.5 a1 1 0 0 0 -1 -1 H2.5 a1 1 0 0 0 -1 1 V7 a1 1 0 0 0 1 1 H4" />
    </svg>
  )
}

// ── chip 모델 ─────────────────────────────────────────────────────────────────

type ChipDef =
  | { kind: "head"; name: string; hasRemote: boolean }
  | { kind: "branch"; name: string; hasRemote: boolean }
  | { kind: "tag"; name: string }
  | { kind: "remote"; shortName: string; fullName: string }

function buildChips(refs: readonly Ref[]): ChipDef[] {
  const localNames = new Set(refs.filter((r) => r.type === "branch").map((r) => r.name))
  const pairedRemotes = new Set<string>()
  const localToPairedRemote = new Map<string, string>()

  for (const r of refs) {
    if (r.type !== "remote") continue
    // "origin/main" → "main", "upstream/feature/x" → "feature/x"
    const loc = r.name.split("/").slice(1).join("/")
    if (localNames.has(loc)) {
      pairedRemotes.add(r.name)
      if (!localToPairedRemote.has(loc)) localToPairedRemote.set(loc, r.name)
    }
  }

  const chips: ChipDef[] = []
  for (const r of refs) {
    if (r.type === "head") continue
    if (r.type === "branch") {
      chips.push({
        kind: r.current ? "head" : "branch",
        name: r.name,
        hasRemote: localToPairedRemote.has(r.name),
      })
    } else if (r.type === "tag") {
      chips.push({ kind: "tag", name: r.name })
    } else if (r.type === "remote" && !pairedRemotes.has(r.name) && !r.name.endsWith("/HEAD")) {
      // origin/HEAD 는 기본 브랜치를 가리키는 symref 라 같은 commit 의 origin/main 과 중복이다
      chips.push({
        kind: "remote",
        shortName: r.name.split("/").slice(1).join("/") || r.name,
        fullName: r.name,
      })
    }
  }
  return chips
}

function RemoteMark() {
  return (
    <span class="chip-remote-icon">
      <IconGlobe />
    </span>
  )
}

function ChipElement(props: { chip: ChipDef; color: string }) {
  const chip = props.chip
  if (chip.kind === "head") {
    return (
      <span class="chip chip-head" title={chip.name}>
        <IconCheck />
        <span class="chip-name">{chip.name}</span>
        {chip.hasRemote && <RemoteMark />}
      </span>
    )
  }
  if (chip.kind === "branch") {
    return (
      <span
        class="chip chip-branch"
        style={{ "--chip": props.color } as Record<string, string>}
        title={chip.name}
      >
        <IconBranch />
        <span class="chip-name">{chip.name}</span>
        {chip.hasRemote && <RemoteMark />}
      </span>
    )
  }
  if (chip.kind === "tag") {
    return (
      <span class="chip chip-tag" title={chip.name}>
        <IconTag />
        <span class="chip-name">{chip.name}</span>
      </span>
    )
  }
  return (
    <span class="chip chip-remote" title={chip.fullName}>
      <IconGlobe />
      <span class="chip-name">{chip.shortName}</span>
    </span>
  )
}

// max 를 넘는 chip 은 `+N` 으로 접는다. 접힌 이름은 title 로 볼 수 있게 남긴다
export function RefChips(props: {
  refs: readonly Ref[]
  color: string
  class: string
  max?: number
}) {
  const chips = buildChips(props.refs)
  if (chips.length === 0) return null
  const max = props.max ?? chips.length
  const hidden = chips.slice(max)
  return (
    <div class={props.class}>
      <For each={chips.slice(0, max)}>
        {(chip) => <ChipElement chip={chip} color={props.color} />}
      </For>
      {hidden.length > 0 && (
        <span
          class="chip chip-overflow"
          title={hidden.map((c) => (c.kind === "remote" ? c.fullName : c.name)).join(", ")}
        >
          +{hidden.length}
        </span>
      )}
    </div>
  )
}
