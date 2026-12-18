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

export const ROW_H = 26 // px, 그래프 행 높이
const LANE_W = 14 // px, 레인 너비
const OVERSCAN = 8 // 가시 범위 외 미리 렌더링할 행 수

// ── SVG 헬퍼 ──────────────────────────────────────────────────────────────────
// 한 화면 행 = gg 의 commit 행(위 절반) + connector 행(아래 절반).
// node 를 행 가운데(NODE_Y)에 두어 텍스트 baseline 과 맞추고, connector 곡선이 node 에서 출발하게 한다.

const NODE_Y = ROW_H / 2
const MID_Y = (ROW_H * 3) / 4 // connector 행의 가로선 높이
const STROKE = "1.5"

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
        if (cell.sym === "│")
          return <line x1={cx} y1={0} x2={cx} y2={NODE_Y} stroke={color} stroke-width={STROKE} />
        if (cell.sym !== "●" && cell.sym !== "◆") return null
        // 이전 행 connector 가 이 열로 내려올 때만 node 위쪽 stub 을 그린다 — 맨 위 tip 처럼
        // 위에서 들어오는 선이 없는데 그리면 고아 선이 생긴다
        const above = props.prev?.[i]
        const stub =
          above && SYM_MASK[above.sym] & DOWN ? (
            <line
              x1={cx}
              y1={0}
              x2={cx}
              y2={NODE_Y}
              stroke={laneColor(above.vColor ?? above.color)}
              stroke-width={STROKE}
            />
          ) : null
        const node =
          cell.sym === "●" ? (
            <circle
              cx={cx}
              cy={NODE_Y}
              r={props.hollow ? 3.5 : 4}
              fill={props.hollow ? "none" : color}
              stroke={props.hollow ? color : "none"}
              stroke-width={STROKE}
            />
          ) : (
            <polygon
              points={`${cx},${NODE_Y - 4.5} ${cx + 4.5},${NODE_Y} ${cx},${NODE_Y + 4.5} ${cx - 4.5},${NODE_Y}`}
              fill={color}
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
          <path d={s.d} fill="none" stroke={laneColor(s.color)} stroke-width={STROKE} />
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

function refChipBg(r: Ref): { bg: string; fg: string; border: string } {
  if (r.type === "head") return { bg: "#238636", fg: "#fff", border: "transparent" }
  if (r.type === "tag") return { bg: "transparent", fg: "#e3b341", border: "#6e4c05" }
  if (r.type === "remote") {
    if (r.originHead) return { bg: "transparent", fg: "#79c0ff", border: "#1f6feb" }
    return { bg: "transparent", fg: "#8b949e", border: "#30363d" }
  }
  if (r.current) return { bg: "#b08800", fg: "#fff", border: "transparent" }
  if (r.isDefault) return { bg: "#1f4f8e", fg: "#79c0ff", border: "#1f6feb" }
  return { bg: "transparent", fg: "#79c0ff", border: "#388bfd" }
}

function RefChip(props: { r: Ref }) {
  const s = () => refChipBg(props.r)
  return (
    <span
      style={{
        display: "inline-block",
        "font-size": "11px",
        "font-family": "monospace",
        "line-height": "16px",
        padding: "0 4px",
        "border-radius": "3px",
        "background-color": s().bg,
        color: s().fg,
        border: `1px solid ${s().border}`,
        "white-space": "nowrap",
        "flex-shrink": "0",
        "max-width": "140px",
        overflow: "hidden",
        "text-overflow": "ellipsis",
      }}
      title={props.r.name}
    >
      {props.r.name}
    </span>
  )
}

// ── 행 콘텐츠 ──────────────────────────────────────────────────────────────────

// 호출부가 commit 단위로 keyed 마운트하므로 props.commit 은 이 컴포넌트 수명 동안 바뀌지 않는다
function RowContent(props: { commit: CommitRow }) {
  const c = props.commit
  if (c.hash === UNCOMMITTED) {
    const u = c.uncommitted
    return (
      <div
        style={{
          display: "flex",
          gap: "0.5rem",
          "align-items": "center",
          overflow: "hidden",
          flex: "1",
          "min-width": "0",
        }}
      >
        <span style={{ color: "#f7c948", "font-weight": "600", "flex-shrink": "0" }}>
          Uncommitted changes
        </span>
        <Show when={u}>
          {(uc) => (
            <span
              style={{ display: "flex", gap: "0.3rem", "font-size": "12px", "flex-shrink": "0" }}
            >
              <Show when={uc().staged > 0}>
                <span style={{ color: "#3fb950" }}>+{uc().staged}</span>
              </Show>
              <Show when={uc().unstaged > 0}>
                <span style={{ color: "#f7c948" }}>~{uc().unstaged}</span>
              </Show>
              <Show when={uc().untracked > 0}>
                <span style={{ color: "#8b949e" }}>?{uc().untracked}</span>
              </Show>
              <Show when={uc().conflicts > 0}>
                <span style={{ color: "#f85149" }}>!{uc().conflicts}</span>
              </Show>
            </span>
          )}
        </Show>
      </div>
    )
  }

  return (
    <div
      style={{
        display: "flex",
        gap: "0.4rem",
        "align-items": "center",
        overflow: "hidden",
        flex: "1",
        "min-width": "0",
      }}
    >
      {/* Solid 2 For keyed=true (기본): item은 Accessor 아닌 raw 값 */}
      <For each={c.refs}>{(r: Ref, _idx: Accessor<number>) => <RefChip r={r} />}</For>
      <span
        style={{
          flex: "1",
          overflow: "hidden",
          "text-overflow": "ellipsis",
          "white-space": "nowrap",
          color: "#c9d1d9",
          "font-size": "13px",
        }}
        title={c.subject}
      >
        {c.subject}
      </span>
      <span
        style={{
          color: "#6e7681",
          "font-size": "12px",
          "flex-shrink": "0",
          "max-width": "120px",
          overflow: "hidden",
          "text-overflow": "ellipsis",
          "white-space": "nowrap",
        }}
      >
        {c.author}
      </span>
      <span
        style={{
          color: "#6e7681",
          "font-size": "12px",
          "flex-shrink": "0",
          "min-width": "52px",
          "text-align": "right",
        }}
      >
        {relativeDate(c.commitDate)}
      </span>
      <span
        style={{
          color: "#484f58",
          "font-family": "monospace",
          "font-size": "12px",
          "flex-shrink": "0",
        }}
      >
        {c.shortHash}
      </span>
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
    <div
      ref={containerRef}
      style={{
        position: "relative",
        height: "100%",
        "overflow-y": "scroll",
        "overflow-x": "auto",
      }}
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

            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: 키보드 내비게이션은 App 전역 핸들러에서 처리
              // biome-ignore lint/a11y/noStaticElementInteractions: 그래프 행은 클릭으로 커밋 선택
              <div
                style={{
                  position: "absolute",
                  top: `${globalIdx * ROW_H}px`,
                  left: 0,
                  right: 0,
                  height: `${ROW_H}px`,
                  display: "flex",
                  "align-items": "center",
                  padding: "0 8px 0 0",
                  cursor: "pointer",
                  "background-color": isSelected()
                    ? "#2d333b"
                    : isCurrent()
                      ? "#2a3a1a"
                      : isMatch()
                        ? "#1f2a1a"
                        : "transparent",
                  "border-left": isSelected() ? "2px solid #58a6ff" : "2px solid transparent",
                  "box-sizing": "border-box",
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
                  {(c) => <RowContent commit={c} />}
                </Show>
              </div>
            )
          }}
        </For>
      </div>
      <Show when={props.loadingMore}>
        <div
          style={{ "text-align": "center", padding: "8px", color: "#6e7681", "font-size": "12px" }}
        >
          Loading…
        </div>
      </Show>
    </div>
  )
}
