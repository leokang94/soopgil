// 가상화된 그래프 목록 — 5000+ 행에서도 부드럽게 렌더링
// 열 구성: ref 칩 열 | 레인 그래프 열 | 커밋 메시지 | 작성자 | 날짜 | SHA
// node: avatar circle(일반), 작은 circle(머지), 점선 circle(작업트리)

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
import type { CommitRow } from "../shared/schemas.ts"
import { UNCOMMITTED } from "../shared/schemas.ts"
import { Avatar } from "./avatar.tsx"
import { laneColor } from "./colors.ts"
import { act } from "./input/actions.ts"
import { RefChips } from "./ref-chips.tsx"
import "./app.css"

// 터치 여부는 로드 시 고정 — 세션 중 입력 장치가 바뀌는 경우는 없다
const IS_COARSE = window.matchMedia("(pointer: coarse)").matches
const OVERSCAN = 8 // 가시 범위 외 미리 렌더링할 행 수
const STROKE = 2
const MERGE_R = 4 // 머지 커밋 작은 circle 반지름

// 행 높이와 SVG 좌표를 한 곳에서 계산한다.
// rowH 는 coarse + narrow 조합에 따라 달라지므로 컴포넌트 안에서 반응형으로 계산한다.
// 여기서 미리 꺼낸 상수는 사용하지 않는다.
interface Geo {
  rowH: number
  nodeY: number // SVG 내 commit node 의 y 중심
  midY: number // SVG 내 connector 꺾임 y
  avatarD: number
  avatarR: number
  laneW: number
}

function makeGeo(rowH: number): Geo {
  // 좁은 2줄 행(rowH=52)에서 node 는 위쪽 절반 중앙에 그린다
  const nodeY = rowH >= 52 ? 18 : rowH / 2
  const midY = rowH >= 52 ? 32 : (rowH * 3) / 4
  // avatar 지름: 36px 행 이상에서 22px, 그 아래 18px
  const avatarD = rowH >= 36 ? 22 : 18
  const avatarR = avatarD / 2
  // lane 폭 = avatar 지름 + 양옆 3px — 더 좁으면 이웃 lane 과 겹친다
  const laneW = avatarD + 6
  return { rowH, nodeY, midY, avatarD, avatarR, laneW }
}

// ── localStorage 컬럼 폭 ─────────────────────────────────────────────────────
// { ref: px, graph: px } — graph 는 최소 폭(실제는 max(graphMin, laneCount×laneW))

const COLS_KEY = "soopgil.graphCols"
const DEFAULT_REF_W = 180
const DEFAULT_GRAPH_MIN_W = 48

function loadCols(): { ref: number; graphMin: number } {
  try {
    const s = localStorage.getItem(COLS_KEY)
    if (s) {
      const p = JSON.parse(s) as unknown
      if (p && typeof p === "object") {
        const o = p as Record<string, unknown>
        const ref = typeof o.ref === "number" ? o.ref : DEFAULT_REF_W
        const graphMin = typeof o.graph === "number" ? o.graph : DEFAULT_GRAPH_MIN_W
        return { ref, graphMin }
      }
    }
  } catch {}
  return { ref: DEFAULT_REF_W, graphMin: DEFAULT_GRAPH_MIN_W }
}

function saveCols(ref: number, graphMin: number) {
  try {
    localStorage.setItem(COLS_KEY, JSON.stringify({ ref, graph: graphMin }))
  } catch {}
}

// ── 날짜 포맷 ─────────────────────────────────────────────────────────────────
// 'Dec 28' (올해), 'Dec 28, 2024' (다른 연도), title 에 절대시각(UTC)

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

function shortDate(unix: number): { text: string; title: string } {
  if (unix === Number.MAX_SAFE_INTEGER) return { text: "", title: "" }
  const d = new Date(unix * 1000)
  const mon = MONTHS[d.getMonth()]!
  const day = d.getDate()
  const year = d.getFullYear()
  const isCurrentYear = year === new Date().getFullYear()
  const text = isCurrentYear ? `${mon} ${day}` : `${mon} ${day}, ${year}`
  const title = `${d.toISOString().replace("T", " ").slice(0, -1)} UTC`
  return { text, title }
}

// ── SVG 렌더링 ────────────────────────────────────────────────────────────────
// commit 행(상단 절반): 세로 passthrough │, node circle, stub 위
// connector 행(하단 절반): 곡선 베지어 경로

function CommitCells(props: {
  cells: readonly Cell[]
  prev: readonly Cell[] | undefined
  hollow: boolean // 작업 트리 행 → 점선 circle
  geo: Geo
}) {
  // props.geo 를 구조분해하지 않는다 — geo 가 바뀌면 JSX 전체가 반응형으로 갱신돼야 한다
  return (
    <>
      {props.cells.map((cell, i) => {
        const cx = i * props.geo.laneW + props.geo.laneW / 2
        const color = laneColor(cell.color)

        // 세로 passthrough 선
        if (cell.sym === "│")
          return (
            <line
              x1={cx}
              y1={0}
              x2={cx}
              y2={props.geo.nodeY}
              style={{ stroke: color }}
              stroke-width={STROKE}
            />
          )

        if (cell.sym !== "●" && cell.sym !== "◆") return null

        // 이전 connector 에서 내려오는 stub — node circle 위쪽까지만
        const above = props.prev?.[i]
        const hasStubAbove = above !== undefined && (SYM_MASK[above.sym] & DOWN) !== 0
        const stubColor = hasStubAbove ? laneColor(above.vColor ?? above.color) : color

        if (props.hollow) {
          // 작업 트리: 점선 빈 circle
          return (
            <>
              {hasStubAbove && (
                <line
                  x1={cx}
                  y1={0}
                  x2={cx}
                  y2={props.geo.nodeY - props.geo.avatarR}
                  style={{ stroke: stubColor }}
                  stroke-width={STROKE}
                />
              )}
              <circle
                cx={cx}
                cy={props.geo.nodeY}
                r={props.geo.avatarR - 1}
                fill="none"
                style={{ stroke: color }}
                stroke-width={STROKE}
                stroke-dasharray="3 2"
              />
            </>
          )
        }

        if (cell.sym === "◆") {
          // 머지 커밋: 작은 채운 circle (r≈4)
          return (
            <>
              {hasStubAbove && (
                <line
                  x1={cx}
                  y1={0}
                  x2={cx}
                  y2={props.geo.nodeY - MERGE_R - 1}
                  style={{ stroke: stubColor }}
                  stroke-width={STROKE}
                />
              )}
              <circle cx={cx} cy={props.geo.nodeY} r={MERGE_R} style={{ fill: color }} />
            </>
          )
        }

        // 일반 커밋 ●: Avatar HTML 이 node 를 그리므로 stub 만 그린다
        return hasStubAbove ? (
          <line
            x1={cx}
            y1={0}
            x2={cx}
            y2={props.geo.nodeY - props.geo.avatarR + 1}
            style={{ stroke: stubColor }}
            stroke-width={STROKE}
          />
        ) : null
      })}
    </>
  )
}

// connector 행 — 베지어 곡선으로 부드럽게 꺾임
function connectorStrokes(cell: Cell, i: number, geo: Geo): { d: string; color: number }[] {
  const { nodeY, midY, rowH, laneW } = geo
  const mask = SYM_MASK[cell.sym]
  const cx = i * laneW + laneW / 2
  const lx = i * laneW
  const rx = lx + laneW
  const up = (mask & UP) !== 0
  const down = (mask & DOWN) !== 0
  const left = (mask & LEFT) !== 0
  const right = (mask & RIGHT) !== 0
  const strokes: { d: string; color: number }[] = []
  const side = (d: string) => strokes.push({ d, color: cell.color })

  if (up && down) strokes.push({ d: `M${cx},${nodeY} V${rowH}`, color: cell.vColor ?? cell.color })
  if (left && right) {
    side(`M${lx},${midY} H${rx}`)
    if (up !== down) side(up ? `M${cx},${nodeY} V${midY}` : `M${cx},${midY} V${rowH}`)
  } else if (up && down) {
    if (left) side(`M${lx},${midY} H${cx}`)
    if (right) side(`M${cx},${midY} H${rx}`)
  } else if (up) {
    if (right) side(`M${cx},${nodeY} V${midY - 4} Q${cx},${midY} ${cx + 4},${midY} H${rx}`)
    if (left) side(`M${cx},${nodeY} V${midY - 4} Q${cx},${midY} ${cx - 4},${midY} H${lx}`)
  } else if (down) {
    if (left) side(`M${lx},${midY} H${cx - 4} Q${cx},${midY} ${cx},${midY + 4} V${rowH}`)
    if (right) side(`M${rx},${midY} H${cx + 4} Q${cx},${midY} ${cx},${midY + 4} V${rowH}`)
  }
  return strokes
}

function ConnectorCells(props: { cells: readonly Cell[]; geo: Geo }) {
  return (
    <>
      {props.cells.flatMap((cell, i) =>
        connectorStrokes(cell, i, props.geo).map((s) => (
          <path d={s.d} fill="none" style={{ stroke: laneColor(s.color) }} stroke-width={STROKE} />
        )),
      )}
    </>
  )
}

function RowSvg(props: {
  row: GraphRow
  prev: GraphRow | undefined
  graphWidth: number
  hasRefs: boolean // ref 가 있으면 ref 열 → node 1px 연결선을 그린다
  geo: Geo
}) {
  // props.geo 를 구조분해하지 않는다 — geo 가 바뀌면 JSX 가 반응형으로 갱신돼야 한다

  return (
    <svg
      aria-hidden="true"
      width={Math.max(props.graphWidth, 1) * props.geo.laneW}
      height={props.geo.rowH}
      style={{ display: "block", width: "100%", height: `${props.geo.rowH}px` }}
    >
      <ConnectorCells cells={props.row.connector} geo={props.geo} />
      {/* ref-to-node 연결선: node circle 뒤에 그려 node 가 선 끝을 덮는다 */}
      {props.hasRefs && (
        <line
          x1={0}
          y1={props.geo.nodeY}
          x2={props.row.col * props.geo.laneW + props.geo.laneW / 2}
          y2={props.geo.nodeY}
          style={{ stroke: laneColor(props.row.color) }}
          stroke-width={1}
        />
      )}
      <CommitCells
        cells={props.row.commit}
        prev={props.prev?.connector}
        hollow={props.row.hash === UNCOMMITTED}
        geo={props.geo}
      />
    </svg>
  )
}

// ── 행 콘텐츠 (subject · author · date · SHA) ────────────────────────────────
// ref 열과 graph 열은 호출부가 직접 렌더링한다

function RowContent(props: {
  commit: CommitRow
  commitColor: string
  // 좁은 화면에서 두 줄 레이아웃을 사용한다
  isNarrow: boolean
}) {
  const c = props.commit

  if (c.hash === UNCOMMITTED) {
    const u = c.uncommitted
    return (
      <>
        <div class="gl-subject-col">
          <span class="gl-uncommitted-label">작업 트리 변경사항</span>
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
        <Show when={!props.isNarrow}>
          <div class="gl-author-col" />
          <div class="gl-date-col" />
          <div class="gl-sha-col" />
        </Show>
      </>
    )
  }

  const date = shortDate(c.commitDate)

  // props.isNarrow 변경을 추적하는 Show 로 두 레이아웃을 전환한다
  // if/early-return 은 컴포넌트 초기값으로 고정되므로 반응형이 아니다
  return (
    <Show
      when={props.isNarrow}
      fallback={
        <>
          <div class="gl-subject-col">
            {/* 좁은 화면에서만 표시 — wide 에서는 ref 열이 담당 */}
            <RefChips class="gl-inline-chips" refs={c.refs} color={props.commitColor} />
            <span class="gl-subject" title={c.subject}>
              {c.subject}
            </span>
          </div>
          <div class="gl-author-col">
            <span class="gl-author">{c.author}</span>
          </div>
          <div class="gl-date-col">
            <span class="gl-date num" title={date.title}>
              {date.text}
            </span>
          </div>
          <div class="gl-sha-col">
            <span class="gl-hash mono">{c.shortHash}</span>
          </div>
        </>
      }
    >
      <div class="gl-narrow-content">
        <span class="gl-subject" title={c.subject}>
          {c.subject}
        </span>
        <div class="gl-narrow-meta">
          <RefChips
            class="gl-inline-chips gl-narrow-chips"
            refs={c.refs}
            color={props.commitColor}
          />
          <span class="gl-author">{c.author}</span>
          <span class="gl-date num" title={date.title}>
            {date.text}
          </span>
          <span class="gl-hash mono">{c.shortHash}</span>
        </div>
      </div>
    </Show>
  )
}

// ── 컬럼 헤더 ─────────────────────────────────────────────────────────────────

function ColHeader(props: {
  ref: (el: HTMLDivElement) => void
  onDragRef: (e: MouseEvent) => void
  onDragGraph: (e: MouseEvent) => void
  onKeyRef: (e: KeyboardEvent) => void
  onKeyGraph: (e: KeyboardEvent) => void
}) {
  return (
    <div ref={props.ref} class="gl-col-header">
      <div class="gl-col-ref-header">
        브랜치 / 태그
        <button
          type="button"
          class="gl-drag-handle"
          aria-label="ref 열 너비 조절"
          onMouseDown={props.onDragRef}
          onKeyDown={props.onKeyRef}
        />
      </div>
      <div class="gl-col-graph-header">
        그래프
        <button
          type="button"
          class="gl-drag-handle"
          aria-label="graph 열 너비 조절"
          onMouseDown={props.onDragGraph}
          onKeyDown={props.onKeyGraph}
        />
      </div>
      <div class="gl-col-subject-header">커밋 메시지</div>
      <div class="gl-col-author-header">작성자</div>
      <div class="gl-col-date-header">날짜</div>
      <div class="gl-col-sha-header">SHA</div>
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
  hasMore: boolean
  loadingMore: boolean
  onScrollNearBottom: () => void
  // 외부에서 전달하는 ≤640px 여부 — App 이 미디어 쿼리를 추적한다
  isNarrow: boolean
}

export function GraphList(props: GraphListProps) {
  let containerRef!: HTMLDivElement
  let headerRef!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [containerH, setContainerH] = createSignal(600)
  const [hasFocus, setHasFocus] = createSignal(false)

  // 행 높이를 반응형으로 계산한다.
  // isNarrow(≤640px)면 터치·데스크톱 모두 두 줄 행 — RowContent 의 Show 조건과 일치시킨다.
  // 넓은 뷰포트로 돌아오면 한 줄 행으로 되돌아가므로 가상화 계산이 자동으로 갱신된다.
  const geo = createMemo<Geo>(() => {
    if (props.isNarrow) return makeGeo(52) // 좁은 화면: 두 줄 행(터치·데스크톱 모두)
    if (IS_COARSE) return makeGeo(36) // 넓은 터치: 단일 행
    return makeGeo(28) // 데스크톱
  })

  // 컬럼 폭 — localStorage 에서 복원
  const initCols = loadCols()
  const [refColW, setRefColW] = createSignal(initCols.ref)
  const [graphColMinW, setGraphColMinW] = createSignal(initCols.graphMin)

  // 실제 graph 열 너비: 최소 설정값과 현재 lane 수 중 큰 값
  const graphColW = createMemo(() => Math.max(graphColMinW(), props.graph.width * geo().laneW))

  createEffect(
    () => null,
    () => {
      setContainerH(containerRef.clientHeight)
      const ro = new ResizeObserver(() => setContainerH(containerRef.clientHeight))
      ro.observe(containerRef)
      onCleanup(() => ro.disconnect())
    },
  )

  const totalH = () => props.graph.rows.length * geo().rowH
  const startIdx = () => Math.max(0, Math.floor(scrollTop() / geo().rowH) - OVERSCAN)
  const endIdx = () =>
    Math.min(
      props.graph.rows.length,
      Math.ceil((scrollTop() + containerH()) / geo().rowH) + OVERSCAN,
    )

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
      const rh = geo().rowH
      const rowTop = idx * rh
      const rowBottom = rowTop + rh
      const st = containerRef.scrollTop
      const ch = containerRef.clientHeight
      const pad = rh * 3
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
    // 헤더와 행의 가로 스크롤 위치를 맞춘다
    headerRef.scrollLeft = el.scrollLeft
    const rh = geo().rowH
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < rh * 15
    if (nearBottom && !props.loadingMore && props.hasMore) props.onScrollNearBottom()
  }

  // ── 헤더 드래그 핸들러 ─────────────────────────────────────────────────────
  // ref 열 오른쪽 경계 드래그 → refColW
  function onDragRef(e: MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = refColW()
    const onMove = (me: MouseEvent) => {
      setRefColW(Math.max(60, startW + me.clientX - startX))
    }
    const onUp = () => {
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
      saveCols(refColW(), graphColMinW())
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  // graph 열 오른쪽 경계 드래그 → graphColMinW
  function onDragGraph(e: MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = graphColW()
    const onMove = (me: MouseEvent) => {
      setGraphColMinW(Math.max(32, startW + me.clientX - startX))
    }
    const onUp = () => {
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
      saveCols(refColW(), graphColMinW())
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  // 방향키로 열 너비 조절 (Shift 로 5× 스텝)
  function onKeyRef(e: KeyboardEvent) {
    const step = e.shiftKey ? 20 : 4
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setRefColW((w) => Math.max(60, w - step))
      saveCols(refColW(), graphColMinW())
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setRefColW((w) => Math.max(60, w + step))
      saveCols(refColW(), graphColMinW())
    }
  }

  function onKeyGraph(e: KeyboardEvent) {
    const step = e.shiftKey ? 20 : 4
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setGraphColMinW((w) => Math.max(32, w - step))
      saveCols(refColW(), graphColMinW())
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setGraphColMinW((w) => Math.max(32, w + step))
      saveCols(refColW(), graphColMinW())
    }
  }

  const scrollEl = (
    <div
      ref={containerRef}
      class={hasFocus() ? "gl-scroll gl-focused" : "gl-scroll"}
      tabindex={0}
      onFocus={() => setHasFocus(true)}
      onBlur={() => setHasFocus(false)}
      onScroll={handleScroll}
      style={{ position: "relative", flex: "1", "overflow-y": "scroll", "overflow-x": "auto" }}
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
            const commitColor = () => laneColor(row()?.color ?? -1)
            const isRegular = () => {
              const r = row()
              return r && r.hash !== UNCOMMITTED && r.commit[r.col]?.sym === "●"
            }
            const rowClass = () => {
              if (isCurrent()) return "gl-row gl-row-current"
              if (isSelected()) return "gl-row gl-row-selected"
              if (isMatch()) return "gl-row gl-row-match"
              return "gl-row"
            }

            return (
              <div
                class={rowClass()}
                style={{ top: `${globalIdx * geo().rowH}px`, height: `${geo().rowH}px` }}
                {...(commit() ? act({ type: "openCommit", rev: commit()!.hash }) : {})}
              >
                {/* ref 열 — 좁은 container 에서는 CSS 가 숨긴다 */}
                <div class="gl-ref-col">
                  <Show when={commit()}>
                    {(c) => (
                      <RefChips
                        class="gl-ref-chips"
                        refs={c().refs}
                        color={commitColor()}
                        max={2}
                      />
                    )}
                  </Show>
                </div>

                {/* graph 열: SVG lane + avatar/circle overlay */}
                <div class="gl-graph-col">
                  <Show when={row()}>
                    {(r) => (
                      <>
                        <RowSvg
                          row={r()}
                          prev={props.graph.rows[globalIdx - 1]}
                          graphWidth={props.graph.width}
                          hasRefs={(commit()?.refs.length ?? 0) > 0}
                          geo={geo()}
                        />
                        {/* 일반 커밋에만 avatar overlay — 머지·작업트리는 SVG circle */}
                        <Show when={isRegular()}>
                          <div
                            class="gl-node-avatar"
                            style={{
                              left: `${r().col * geo().laneW + (geo().laneW - geo().avatarD) / 2}px`,
                              top: `${geo().nodeY - geo().avatarR}px`,
                              // inline-flex strut 이 box 를 수직으로 늘리지 않도록 정확한 정사각형을 강제한다
                              width: `${geo().avatarD}px`,
                              height: `${geo().avatarD}px`,
                            }}
                          >
                            <Avatar
                              url={commit()?.authorAvatar}
                              name={commit()?.author ?? ""}
                              size={geo().avatarD}
                              ring={commitColor()}
                            />
                          </div>
                        </Show>
                      </>
                    )}
                  </Show>
                </div>

                {/* 나머지 열: subject · author · date · sha */}
                <Show when={commit()} keyed>
                  {(c) => (
                    <RowContent commit={c} commitColor={commitColor()} isNarrow={props.isNarrow} />
                  )}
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

  return (
    <div
      class="gl-wrapper"
      style={
        {
          "--ref-col-w": `${refColW()}px`,
          "--graph-col-w": `${graphColW()}px`,
        } as Record<string, string>
      }
    >
      <ColHeader
        ref={(el) => (headerRef = el)}
        onDragRef={onDragRef}
        onDragGraph={onDragGraph}
        onKeyRef={onKeyRef}
        onKeyGraph={onKeyGraph}
      />
      {scrollEl}
    </div>
  )
}
