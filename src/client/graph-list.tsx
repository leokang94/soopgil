// 가상화된 그래프 목록 — 5000+ 행에서도 부드럽게 렌더링
// 각 행은 SVG(레인 그래프) + 커밋 정보(ref 칩, 제목, 작성자, 날짜)로 구성

import type { Accessor } from "solid-js"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  type Cell,
  DOWN,
  type Graph,
  type GraphRow,
  LEFT,
  RIGHT,
  SYM_MASK,
  UP,
} from "../shared/graph.ts"
import type { CommitRow, Ref } from "../shared/schemas.ts"
import { UNCOMMITTED } from "../shared/schemas.ts"
import { laneColor } from "./colors.ts"
import "./app.css"

// px, 그래프 행 높이 (DESIGN.md 기준 28px). 터치(굵은 포인터)에서는 타깃 최소 36px 로 올린다 —
// CSS min-height 는 inline height 에 지므로 JS 에서 정한다. 행 배치와 SVG 좌표가 모두 이 값을 쓴다.
// 포인터 종류는 세션 중 고정이므로 모듈 초기화 시 한 번만 확인한다.
const ROW_H = window.matchMedia("(pointer: coarse)").matches ? 36 : 28
const LANE_W = 16 // px, 레인 너비
const OVERSCAN = 8 // 가시 범위 외 미리 렌더링할 행 수

// ── SVG 헬퍼 ──────────────────────────────────────────────────────────────────
// 한 화면 행 = gg 의 commit 행(위 절반) + connector 행(아래 절반).
// node 를 행 가운데(NODE_Y)에 두어 텍스트 baseline 과 맞추고, connector 곡선이 node 에서 출발하게 한다.

const NODE_Y = ROW_H / 2
const MID_Y = (ROW_H * 3) / 4 // connector 행의 가로선 높이
const STROKE = 2 // px; number 로 style 에 직접 쓴다

// 블레이즈 치수
const BLZ_W = 5 // 너비 px
const BLZ_H = 11 // 단일 블레이즈 높이 px
const BLZ_RX = 1.5 // 모서리 반지름

function CommitCells(props: {
  cells: readonly Cell[]
  prev: readonly Cell[] | undefined
  // 작업 트리는 아직 commit 이 아니므로 속이 빈 node 로 구분한다
  hollow: boolean
}) {
  return (
    <>
      {props.cells.map((cell, i) => {
        const cx = i * LANE_W + LANE_W / 2
        const color = laneColor(cell.color)
        // 세로 연결선: style 로 stroke 지정 (var() 는 presentation attribute 에서 해석 불가)
        if (cell.sym === "│")
          return (
            <line
              x1={cx}
              y1={0}
              x2={cx}
              y2={NODE_Y}
              style={{ stroke: color }}
              stroke-width={STROKE}
            />
          )
        if (cell.sym !== "●" && cell.sym !== "◆") return null

        // 이전 행 connector 가 이 열로 내려올 때만 node 위쪽 stub 을 그린다
        const above = props.prev?.[i]
        const stub =
          above && SYM_MASK[above.sym] & DOWN ? (
            <line
              x1={cx}
              y1={0}
              x2={cx}
              y2={NODE_Y}
              style={{ stroke: laneColor(above.vColor ?? above.color) }}
              stroke-width={STROKE}
            />
          ) : null

        // ● 일반 커밋: 세로 직사각형 블레이즈
        // ◆ 머지: 위아래 각 BLZ_W×BLZ_W 블레이즈를 2px 간격으로 쌓아 junction 표현
        const bx = cx - BLZ_W / 2
        const node =
          cell.sym === "◆" ? (
            (() => {
              const half = BLZ_W
              const gap = 2
              return (
                <>
                  <rect
                    x={bx}
                    y={NODE_Y - half - gap / 2}
                    width={BLZ_W}
                    height={half}
                    rx={BLZ_RX}
                    style={{ fill: color }}
                  />
                  <rect
                    x={bx}
                    y={NODE_Y + gap / 2}
                    width={BLZ_W}
                    height={half}
                    rx={BLZ_RX}
                    style={{ fill: color }}
                  />
                </>
              )
            })()
          ) : props.hollow ? (
            // 작업 트리 — 점선 아웃라인 블레이즈
            <rect
              x={bx}
              y={NODE_Y - BLZ_H / 2}
              width={BLZ_W}
              height={BLZ_H}
              rx={BLZ_RX}
              style={{ stroke: color }}
              fill="none"
              stroke-width={STROKE}
              stroke-dasharray="2 1.5"
            />
          ) : (
            <rect
              x={bx}
              y={NODE_Y - BLZ_H / 2}
              width={BLZ_W}
              height={BLZ_H}
              rx={BLZ_RX}
              style={{ fill: color }}
            />
          )

        return (
          <>
            {stub}
            {node}
          </>
        )
      })}
    </>
  )
}

// connector 셀을 연결 방향(mask)으로 그린다 — 관통 세로선(vColor)과 곡선·가로선(color)을 따로 칠해
// overlay 로 합쳐진 ├ ┤ ┼ 에서도 두 lane 색이 모두 보이게 한다.
// 곡선은 행 가운데(node 높이)에서 출발해 MID_Y 의 가로선과 만난다.
function connectorStrokes(cell: Cell, i: number): { d: string; color: number }[] {
  const mask = SYM_MASK[cell.sym]
  const cx = i * LANE_W + LANE_W / 2
  const lx = i * LANE_W
  const rx = lx + LANE_W
  const up = (mask & UP) !== 0
  const down = (mask & DOWN) !== 0
  const left = (mask & LEFT) !== 0
  const right = (mask & RIGHT) !== 0
  const strokes: { d: string; color: number }[] = []
  const side = (d: string) => strokes.push({ d, color: cell.color })

  if (up && down)
    strokes.push({ d: `M${cx},${NODE_Y} V${ROW_H}`, color: cell.vColor ?? cell.color })
  if (left && right) {
    side(`M${lx},${MID_Y} H${rx}`)
    // ┬ ┴: 가로선에 한쪽 세로 stub 만 붙는다
    if (up !== down) side(up ? `M${cx},${NODE_Y} V${MID_Y}` : `M${cx},${MID_Y} V${ROW_H}`)
  } else if (up && down) {
    if (left) side(`M${lx},${MID_Y} H${cx}`)
    if (right) side(`M${cx},${MID_Y} H${rx}`)
  } else if (up) {
    if (right) side(`M${cx},${NODE_Y} V${MID_Y - 4} Q${cx},${MID_Y} ${cx + 4},${MID_Y} H${rx}`)
    if (left) side(`M${cx},${NODE_Y} V${MID_Y - 4} Q${cx},${MID_Y} ${cx - 4},${MID_Y} H${lx}`)
  } else if (down) {
    if (left) side(`M${lx},${MID_Y} H${cx - 4} Q${cx},${MID_Y} ${cx},${MID_Y + 4} V${ROW_H}`)
    if (right) side(`M${rx},${MID_Y} H${cx + 4} Q${cx},${MID_Y} ${cx},${MID_Y + 4} V${ROW_H}`)
  }
  return strokes
}

function ConnectorCells(props: { cells: readonly Cell[] }) {
  return (
    <>
      {props.cells.flatMap((cell, i) =>
        connectorStrokes(cell, i).map((s) => (
          // fill·stroke 를 style 로 지정 — SVG presentation attribute 는 var() 해석 불가
          <path d={s.d} fill="none" style={{ stroke: laneColor(s.color) }} stroke-width={STROKE} />
        )),
      )}
    </>
  )
}

function RowSvg(props: { row: GraphRow; prev: GraphRow | undefined; graphWidth: number }) {
  return (
    <svg
      aria-hidden="true"
      width={Math.max(props.graphWidth, 1) * LANE_W}
      height={ROW_H}
      style={{ display: "block", flex: "none" }}
    >
      <ConnectorCells cells={props.row.connector} />
      <CommitCells
        cells={props.row.commit}
        prev={props.prev?.connector}
        hollow={props.row.hash === UNCOMMITTED}
      />
    </svg>
  )
}

// ── 상대 날짜 ─────────────────────────────────────────────────────────────────

function relativeDate(unix: number): string {
  if (unix === Number.MAX_SAFE_INTEGER) return ""
  const diff = Date.now() / 1000 - unix
  if (diff < 60) return "방금"
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`
  if (diff < 2592000) return `${Math.floor(diff / 86400)}일 전`
  if (diff < 31536000) return `${Math.floor(diff / 2592000)}개월 전`
  return `${Math.floor(diff / 31536000)}년 전`
}

// ── Ref 칩 ──────────────────────────────────────────────────────────────────

function RefChips(props: { refs: readonly Ref[]; commitColor: string }) {
  return (
    <For each={props.refs}>
      {(r: Ref, _idx: Accessor<number>) => {
        if (r.type === "head") {
          // HEAD 단독 chip-head — 연결된 브랜치명은 뒤따르는 type=branch ref 가 chip-branch 로 렌더링한다
          // r.name 은 "HEAD →" 이므로 chip 텍스트로 쓰지 않는다
          return (
            <span class="chip chip-head" title="HEAD">
              HEAD
            </span>
          )
        }
        if (r.type === "branch") {
          return (
            <span
              class="chip chip-branch"
              style={{ "--chip": props.commitColor } as Record<string, string>}
              title={r.name}
            >
              {r.name}
            </span>
          )
        }
        if (r.type === "remote") {
          return (
            <span class="chip chip-remote" title={r.name}>
              {r.name}
            </span>
          )
        }
        // tag
        return (
          <span class="chip chip-tag" title={r.name}>
            {r.name}
          </span>
        )
      }}
    </For>
  )
}

// ── 행 콘텐츠 ──────────────────────────────────────────────────────────────────

// 호출부가 commit 단위로 keyed 마운트하므로 props.commit 은 이 컴포넌트 수명 동안 바뀌지 않는다
function RowContent(props: { commit: CommitRow; commitColor: string }) {
  const c = props.commit
  if (c.hash === UNCOMMITTED) {
    const u = c.uncommitted
    return (
      <div class="gl-uncommitted-content">
        <span class="gl-uncommitted-label">Uncommitted changes</span>
        <Show when={u}>
          {(uc) => (
            <span class="gl-uncommitted-counts">
              <Show when={uc().staged > 0}>
                <span class="num gl-staged">+{uc().staged}</span>
              </Show>
              <Show when={uc().unstaged > 0}>
                <span class="num gl-unstaged">~{uc().unstaged}</span>
              </Show>
              <Show when={uc().untracked > 0}>
                <span class="num gl-untracked">?{uc().untracked}</span>
              </Show>
              <Show when={uc().conflicts > 0}>
                <span class="num gl-conflicts">!{uc().conflicts}</span>
              </Show>
            </span>
          )}
        </Show>
      </div>
    )
  }

  return (
    <div class="gl-row-content">
      <RefChips refs={c.refs} commitColor={props.commitColor} />
      <span class="gl-subject" title={c.subject}>
        {c.subject}
      </span>
      <span class="gl-author">{c.author}</span>
      <span class="gl-date num">{relativeDate(c.commitDate)}</span>
      <span class="gl-hash mono">{c.shortHash}</span>
    </div>
  )
}

// ── GraphList 컴포넌트 ─────────────────────────────────────────────────────────

export interface GraphListProps {
  graph: Graph
  commitMap: ReadonlyMap<string, CommitRow>
  cursorIdx: number
  searchMatchSet: ReadonlySet<string>
  currentMatchHash: string | null
  onSelect: (hash: string, idx: number) => void
  hasMore: boolean
  loadingMore: boolean
  onScrollNearBottom: () => void
}

export function GraphList(props: GraphListProps) {
  let containerRef!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [containerH, setContainerH] = createSignal(600)
  // 목록이 포커스를 가질 때 cursor 행에 accent 아웃라인 표시
  const [hasFocus, setHasFocus] = createSignal(false)

  // Solid 2에 onMount가 없으므로 의존성 없는 createEffect로 마운트 시 초기화
  createEffect(
    () => null,
    () => {
      setContainerH(containerRef.clientHeight)
      const ro = new ResizeObserver(() => setContainerH(containerRef.clientHeight))
      ro.observe(containerRef)
      onCleanup(() => ro.disconnect())
    },
  )

  const totalH = () => props.graph.rows.length * ROW_H

  const startIdx = () => Math.max(0, Math.floor(scrollTop() / ROW_H) - OVERSCAN)
  const endIdx = () =>
    Math.min(props.graph.rows.length, Math.ceil((scrollTop() + containerH()) / ROW_H) + OVERSCAN)

  // 가시 범위 index 목록 — 원시값으로 keying 해야 스크롤 시 겹치는 행의 DOM 이 재사용된다
  const visibleIdx = createMemo(() => {
    const result: number[] = []
    for (let i = startIdx(); i < endIdx(); i++) result.push(i)
    return result
  })

  // cursor 행이 가시 범위를 벗어나면 스크롤해서 보이게 함
  createEffect(
    () => props.cursorIdx,
    (idx) => {
      if (idx < 0 || !containerRef) return
      const rowTop = idx * ROW_H
      const rowBottom = rowTop + ROW_H
      const st = containerRef.scrollTop
      const ch = containerRef.clientHeight
      const pad = ROW_H * 3
      if (rowTop < st + pad) {
        containerRef.scrollTop = Math.max(0, rowTop - pad)
        setScrollTop(containerRef.scrollTop)
      } else if (rowBottom > st + ch - pad) {
        containerRef.scrollTop = rowBottom - ch + pad
        setScrollTop(containerRef.scrollTop)
      }
    },
  )

  function handleScroll(e: Event) {
    const el = e.currentTarget as HTMLDivElement
    setScrollTop(el.scrollTop)
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW_H * 15
    if (nearBottom && !props.loadingMore && props.hasMore) props.onScrollNearBottom()
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 스크롤+포커스 이벤트만 쓰는 가상화 컨테이너
    <div
      ref={containerRef}
      class={hasFocus() ? "gl-focused" : undefined}
      style={{
        position: "relative",
        height: "100%",
        "overflow-y": "scroll",
        "overflow-x": "auto",
      }}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: 그래프 목록은 키보드로 이동하므로 tabindex 필요
      tabindex={0}
      onFocus={() => setHasFocus(true)}
      onBlur={() => setHasFocus(false)}
      onScroll={handleScroll}
    >
      <div style={{ height: `${totalH()}px`, position: "relative" }}>
        <For each={visibleIdx()}>
          {(globalIdx: number) => {
            const row = () => props.graph.rows[globalIdx]
            const commit = () => {
              const r = row()
              return r ? props.commitMap.get(r.hash) : undefined
            }
            const isSelected = () => globalIdx === props.cursorIdx
            const isMatch = () => {
              const r = row()
              return r ? props.searchMatchSet.has(r.hash) : false
            }
            const isCurrent = () => props.currentMatchHash === row()?.hash

            // 커밋 노드의 레인 색 — ref chip 의 --chip 값으로 쓴다
            const commitColor = () => {
              const r = row()
              if (!r) return "var(--fg)"
              const node = r.commit.find((c) => c.sym === "●" || c.sym === "◆")
              return node ? laneColor(node.color) : "var(--fg)"
            }

            // 행 배경 우선순위: current > selected > match > transparent
            const rowClass = () => {
              if (isCurrent()) return "gl-row gl-row-current"
              if (isSelected()) return "gl-row gl-row-selected"
              if (isMatch()) return "gl-row gl-row-match"
              return "gl-row"
            }

            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: 키보드 내비게이션은 App 전역 핸들러에서 처리
              // biome-ignore lint/a11y/noStaticElementInteractions: 그래프 행은 클릭으로 커밋 선택
              <div
                class={rowClass()}
                style={{
                  top: `${globalIdx * ROW_H}px`,
                  height: `${ROW_H}px`,
                }}
                onClick={() => {
                  const c = commit()
                  if (c) props.onSelect(c.hash, globalIdx)
                }}
              >
                <Show when={row()}>
                  {(r) => (
                    <RowSvg
                      row={r()}
                      prev={props.graph.rows[globalIdx - 1]}
                      graphWidth={props.graph.width}
                    />
                  )}
                </Show>
                {/* 행 DOM 은 index 로 재사용되므로 commit 이 바뀌면 RowContent 를 다시 만든다 (keyed) */}
                <Show when={commit()} keyed>
                  {(c) => <RowContent commit={c} commitColor={commitColor()} />}
                </Show>
              </div>
            )
          }}
        </For>
      </div>
      <Show when={props.loadingMore}>
        <div class="gl-loading-more">Loading…</div>
      </Show>
    </div>
  )
}
