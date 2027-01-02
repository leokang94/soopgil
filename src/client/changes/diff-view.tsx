// diff 행 렌더러 — unified/split, 가변 높이 가상화(코드 행 + inline 블록).
// split 모드: 각 절반이 독립적으로 가로 스크롤, gutter 고정.
// 가로 scroll offset 은 CSS variable 로 전달 — 행 재렌더 없이 CSS 가 처리한다.
// syntax 색은 Geist Mono Highlight 글꼴이 칠하므로 여기서는 텍스트만 넘긴다.
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  type DiffPart,
  type DiffRow,
  type Match,
  markMatches,
  type SplitRow,
  splitRows,
} from "../../shared/diff.ts"
import {
  computeOffsets,
  type HeightChange,
  indexAtScrollTop,
  revealScrollTop,
  scrollAnchorDelta,
  visibleRange,
  wrappedLineCount,
} from "../../shared/difflayout.ts"
import {
  commentAnchorRowId,
  type ReviewComment,
  type Selection,
  selectionLastRowId,
} from "../../shared/review.ts"
import { longAct } from "../input/actions.ts"

export const LINE_H = 20
const OVERSCAN_PX = 400
// 블록 항목 초기 추정 높이 (ResizeObserver 가 실제 값으로 덮어씀)
const COMPOSER_INIT_H = 130
const CARD_INIT_H = 90

export interface HunkAction {
  readonly label: string
  readonly run: () => void
}

/** 인라인 comment 카드 한 항목 — queue 의 index 포함 */
export interface InlineComment {
  readonly comment: ReviewComment
  readonly index: number
}

export interface DiffViewProps {
  readonly rows: readonly DiffRow[]
  readonly mode: "unified" | "split"
  // 긴 줄 줄 바꿈 — 켜면 코드 행 높이가 줄 수만큼 늘어 실측으로 가상화한다
  readonly wrap: boolean
  readonly selected: ReadonlySet<string>
  readonly matches: readonly Match[]
  readonly currentMatch: number
  readonly hunkActions: (hunk: string) => readonly HunkAction[]
  readonly onLineClick: (rowId: string, shift: boolean) => void
  readonly onExpand: (rowId: string) => void
  readonly reveal: { readonly rowId: string; readonly n: number } | null
  // 뷰포트 맨 위 코드 행 id — hunk 이동(] [)이 지금 위치를 알아야 한다
  readonly onTopRow: (rowId: string | null) => void

  // ── comment props ──
  /** 현재 파일에 달린 queue 항목 목록 (index 는 전체 queue 기준) */
  readonly inlineComments: readonly InlineComment[]
  /** 열린 composer 의 anchor — null=닫힘, "file"=파일 전체, rowId=그 행 아래 */
  readonly composerAnchor: string | "file" | null
  readonly composerLabel: string
  readonly composerText: string
  readonly onComposerInput: (text: string) => void
  readonly onComposerSubmit: () => void
  readonly onComposerCancel: () => void
  readonly onEditComment: (index: number) => void
  readonly onDeleteComment: (index: number) => void
  /** hover + 버튼 클릭 (line 선택 + composer 열기) */
  readonly onPlusClick: (rowId: string, shift: boolean) => void
  /** + 를 끌어 고른 범위 — anchor 에서 focus 까지 */
  readonly onSelectRange: (anchor: string, focus: string) => void
  /** pill "Comment" 버튼 — 선택이 있고 composer 가 닫혔을 때 */
  readonly onCommentPill: () => void
  /** pill "Clear" 버튼 */
  readonly onClearSel: () => void
  /** composer 가 열릴 때 textarea 에 집중 */
  readonly composerRef?: (el: HTMLTextAreaElement) => void
  /** 선택 (pill 위치 계산에 사용) */
  readonly sel: Selection | null
  /** 롱프레스 lineAction 에 쓸 현재 파일 경로 — null 이면 long-press 비활성 */
  readonly currentFilePath: string | null
}

// ── layout item types ────────────────────────────────────────────────────────

// 화면 항목은 원래 데이터 객체 그대로 쓴다 — <For> 가 참조로 DOM 을 재사용하므로
// composer 가 열리거나 블록 높이가 바뀌어 위치가 밀려도 textarea·행 DOM 이 다시 만들어지지 않는다
const COMPOSER = { composer: true } as const
type Entry = DiffRow | SplitRow | typeof COMPOSER | InlineComment

// 코드 행의 실측 높이를 묶는 키 — split 행은 양쪽 행 id 의 조합이다
function rowKey(line: DiffRow | SplitRow): string {
  if ("id" in line) return line.id
  return line.full ? line.full.id : `${line.left?.id ?? ""}|${line.right?.id ?? ""}`
}

// 줄 바꿈을 켰을 때 아직 그려지지 않은 행이 몇 줄일지 — split 은 긴 쪽을 따른다
function estimateLines(line: DiffRow | SplitRow, cols: number): number {
  if ("id" in line) return wrappedLineCount(line.text, cols)
  if (line.full) return wrappedLineCount(line.full.text, cols)
  return Math.max(
    line.left ? wrappedLineCount(line.left.text, cols) : 1,
    line.right ? wrappedLineCount(line.right.text, cols) : 1,
  )
}

type Ranges = ReadonlyMap<string, { start: number; end: number; current: boolean }[]>

// ── Code span ────────────────────────────────────────────────────────────────

function Code(props: { row: DiffRow; ranges: Ranges }) {
  const parts = createMemo((): DiffPart[] =>
    markMatches(props.row.parts, props.ranges.get(props.row.id) ?? []),
  )
  const changedClass = () => (props.row.kind === "add" ? "chg-add" : "chg-del")
  return (
    <span class="code">
      <For each={parts()}>
        {(p) => (
          <span
            class={
              p.current
                ? "m-cur"
                : p.match
                  ? "m-hit"
                  : p.changed && props.row.kind !== "context"
                    ? changedClass()
                    : undefined
            }
          >
            {p.text}
          </span>
        )}
      </For>
    </span>
  )
}

const KIND_CLASS: Record<DiffRow["kind"], string> = {
  add: "add",
  del: "del",
  context: "ctx",
  hunk: "hunk",
  meta: "meta",
  truncated: "truncated",
  expand: "expand",
}

// ── DiffView ─────────────────────────────────────────────────────────────────

export function DiffView(props: DiffViewProps) {
  let container!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [height, setHeight] = createSignal(600)
  const [leftScrollX, setLeftScrollX] = createSignal(0)
  const [rightScrollX, setRightScrollX] = createSignal(0)
  let leftScrollEl: HTMLDivElement | undefined
  let rightScrollEl: HTMLDivElement | undefined

  // 블록 항목 실측 높이 — 키: "composer" | "card-N"
  const [blockHeights, setBlockHeights] = createSignal<ReadonlyMap<string, number>>(new Map())
  // 줄 바꿈이 켜졌을 때 코드 행의 실측 높이 — 키: rowKey
  const [rowHeights, setRowHeights] = createSignal<ReadonlyMap<string, number>>(new Map())
  // 코드 칸 폭(글자 수) — 그려진 행에서 재고, 아직 안 그려진 행의 줄 수 추정에 쓴다
  const [codeCols, setCodeCols] = createSignal<number | null>(null)
  const [width, setWidth] = createSignal(0)

  createEffect(
    () => null,
    () => {
      setHeight(container.clientHeight)
      setWidth(container.clientWidth)
      const ro = new ResizeObserver(() => {
        setHeight(container.clientHeight)
        setWidth(container.clientWidth)
      })
      ro.observe(container)
      onCleanup(() => ro.disconnect())
    },
  )

  const split = createMemo(() => (props.mode === "split" ? splitRows(props.rows) : null))

  // ── anchor 계산 ───────────────────────────────────────────────────────────

  // rowId → 화면 행 index. split 에서는 left·right 가 한 화면 행을 나눠 쓴다
  const rowIndexOf = createMemo(() => {
    const map = new Map<string, number>()
    const s = split()
    if (s) {
      for (const [i, r] of s.entries()) {
        for (const row of [r.full, r.left, r.right]) if (row) map.set(row.id, i)
      }
    } else {
      for (const [i, r] of props.rows.entries()) map.set(r.id, i)
    }
    return map
  })

  // 블록이 붙는 화면 행 index — 파일 단위는 -1 (맨 위)
  const blockAnchors = createMemo(() => {
    const index = rowIndexOf()
    const at = (rowId: string | null | undefined) => (rowId ? (index.get(rowId) ?? -1) : -1)
    const anchor = props.composerAnchor
    return {
      composer: anchor === null ? null : anchor === "file" ? -1 : at(anchor),
      cards: props.inlineComments.map((ic) => ({
        comment: ic,
        at: ic.comment.side === "file" ? -1 : at(commentAnchorRowId(ic.comment, props.rows)),
      })),
    }
  })

  // ── 평탄 항목 목록 ────────────────────────────────────────────────────────

  const entries = createMemo((): readonly Entry[] => {
    const { composer, cards } = blockAnchors()
    const after = new Map<number, Entry[]>()
    const push = (at: number, entry: Entry) => after.set(at, [...(after.get(at) ?? []), entry])
    // 같은 줄이면 기존 comment 뒤에 새 composer — GitHub 처럼 thread 아래에서 이어 쓴다
    for (const c of cards) push(c.at, c.comment)
    if (composer !== null) push(composer, COMPOSER)
    const lines: readonly (DiffRow | SplitRow)[] = split() ?? props.rows
    const result: Entry[] = [...(after.get(-1) ?? [])]
    for (const [i, line] of lines.entries()) {
      result.push(line)
      const blocks = after.get(i)
      if (blocks) result.push(...blocks)
    }
    return result
  })

  const blockKey = (entry: typeof COMPOSER | InlineComment) =>
    entry === COMPOSER ? "composer" : `card-${(entry as InlineComment).index}`

  // 각 항목의 높이 — 코드 행은 LINE_H(줄 바꿈이면 실측, 없으면 추정), 블록은 실측값(없으면 추정치)
  const heights = createMemo((): readonly number[] => {
    const measured = blockHeights()
    const wrap = props.wrap
    const rowMeasured = rowHeights()
    const cols = codeCols()
    return entries().map((entry) => {
      if ("composer" in entry) return measured.get("composer") ?? COMPOSER_INIT_H
      if ("comment" in entry) return measured.get(blockKey(entry)) ?? CARD_INIT_H
      if (!wrap) return LINE_H
      return (
        rowMeasured.get(rowKey(entry)) ??
        (cols === null ? LINE_H : LINE_H * estimateLines(entry, cols))
      )
    })
  })

  const offsets = createMemo(() => computeOffsets(heights()))
  const totalHeight = () => offsets().at(-1) ?? 0

  const visible = createMemo((): readonly Entry[] => {
    const [start, end] = visibleRange(offsets(), scrollTop(), height(), OVERSCAN_PX)
    return entries().slice(start, end)
  })

  // 맨 위 항목부터 내려가며 첫 코드 행을 찾는다 — 블록(composer·comment)은 건너뛴다
  createEffect(
    () => {
      const list = entries()
      for (let i = indexAtScrollTop(offsets(), scrollTop()); i < list.length; i++) {
        const entry = list[i]!
        if ("id" in entry) return entry.id
        if ("left" in entry) return (entry.full ?? entry.left ?? entry.right)?.id ?? null
      }
      return null
    },
    (id) => props.onTopRow(id),
  )

  const positionOf = createMemo(() => new Map(entries().map((entry, i) => [entry, i])))

  // rowKey → 항목 index — 실측 변화가 어느 offset 에 걸리는지 찾는다
  const rowKeyIndex = createMemo(() => {
    const map = new Map<string, number>()
    for (const [i, entry] of entries().entries()) {
      if ("id" in entry || "left" in entry) map.set(rowKey(entry), i)
    }
    return map
  })

  // rowId → 항목 index (reveal·pill 위치 계산)
  const rowIdToItemIndex = createMemo(() => {
    const map = new Map<string, number>()
    for (const [i, entry] of entries().entries()) {
      if ("id" in entry) map.set(entry.id, i)
      else if ("left" in entry) {
        for (const row of [entry.full, entry.left, entry.right]) if (row) map.set(row.id, i)
      }
    }
    return map
  })

  const ranges = createMemo((): Ranges => {
    const map = new Map<string, { start: number; end: number; current: boolean }[]>()
    props.matches.forEach((m, i) => {
      const list = map.get(m.rowId) ?? []
      list.push({ start: m.start, end: m.end, current: i === props.currentMatch })
      map.set(m.rowId, list)
    })
    return map
  })

  // ── reveal ────────────────────────────────────────────────────────────────

  createEffect(
    () => props.reveal,
    (reveal) => {
      if (!reveal) return
      const itemIdx = rowIdToItemIndex().get(reveal.rowId)
      if (itemIdx === undefined) return
      const target = revealScrollTop(offsets(), heights(), itemIdx, height(), container.scrollTop)
      if (target !== container.scrollTop) {
        container.scrollTop = target
        setScrollTop(target)
      }
    },
  )

  // ── split 가로 스크롤 ─────────────────────────────────────────────────────

  const maxLeftChars = createMemo(() => {
    const s = split()
    if (!s) return 0
    let max = 0
    for (const r of s) if (r.left && r.left.text.length > max) max = r.left.text.length
    return max
  })

  const maxRightChars = createMemo(() => {
    const s = split()
    if (!s) return 0
    let max = 0
    for (const r of s) if (r.right && r.right.text.length > max) max = r.right.text.length
    return max
  })

  function syncScrollX(el: HTMLDivElement, side: "left" | "right") {
    if (side === "left") setLeftScrollX(el.scrollLeft)
    else setRightScrollX(el.scrollLeft)
  }

  function onWheel(e: WheelEvent) {
    // 줄 바꿈이면 가로로 움직일 것이 없다
    if (props.mode !== "split" || props.wrap) return
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 0.5) return // 주로 세로 스크롤
    e.preventDefault()
    const rect = container.getBoundingClientRect()
    const delta = e.deltaX
    if (e.clientX < rect.left + rect.width / 2) {
      if (leftScrollEl) leftScrollEl.scrollLeft = Math.max(0, leftScrollEl.scrollLeft + delta)
    } else {
      if (rightScrollEl) rightScrollEl.scrollLeft = Math.max(0, rightScrollEl.scrollLeft + delta)
    }
  }

  // ── block height 측정 ─────────────────────────────────────────────────────

  // ref 콜백 안에서는 onCleanup 을 쓸 수 없다(Solid 가 반응성을 멈춘다) — 블록을 만드는
  // 렌더 scope 에서 정리를 등록하고, ref 는 관찰만 시작한다
  function observeBlock(key: string) {
    const ro = new ResizeObserver(([entry]) => {
      const h = (entry?.target as HTMLElement | undefined)?.offsetHeight ?? 0
      if (h <= 0) return
      setBlockHeights((prev) => {
        if (prev.get(key) === h) return prev
        const m = new Map(prev)
        m.set(key, h)
        return m
      })
    })
    onCleanup(() => ro.disconnect())
    return (el: HTMLDivElement) => ro.observe(el)
  }

  // ── 줄 바꿈 행 높이 측정 ──────────────────────────────────────────────────

  // 그려진 코드 행 DOM → rowKey. 줄 바꿈이 켜진 동안만 ResizeObserver 로 잰다 —
  // 꺼져 있으면 모든 행이 LINE_H 라 잴 것이 없다
  const rowEls = new Map<HTMLElement, string>()

  // 고정폭 글자 하나의 폭 — 코드 칸 폭을 글자 수로 바꿀 때 쓴다
  function charWidth(): number {
    const probe = document.createElement("span")
    probe.className = "code"
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre"
    probe.textContent = "0".repeat(100)
    container.appendChild(probe)
    const w = probe.getBoundingClientRect().width / 100
    probe.remove()
    return w
  }

  const rowRO = new ResizeObserver((observed) => {
    if (codeCols() === null) {
      const el = observed[0]?.target.querySelector<HTMLElement>(".code")
      // unified 의 .code 는 flex 칸, split 은 inline 이라 폭을 감싼 블록에서 잰다
      const w = el ? el.clientWidth || (el.parentElement?.clientWidth ?? 0) : 0
      if (w > 0) setCodeCols(Math.max(1, Math.floor(w / charWidth())))
    }
    const prev = rowHeights()
    const index = rowKeyIndex()
    const before = heights()
    const next = new Map(prev)
    const changes: HeightChange[] = []
    for (const o of observed) {
      const key = rowEls.get(o.target as HTMLElement)
      const h = (o.target as HTMLElement).offsetHeight
      if (key === undefined || h <= 0 || prev.get(key) === h) continue
      next.set(key, h)
      const i = index.get(key)
      if (i !== undefined) changes.push({ index: i, from: before[i] ?? LINE_H, to: h })
    }
    if (changes.length === 0) return
    const top = container.scrollTop
    const delta = scrollAnchorDelta(offsets(), changes, top)
    setRowHeights(next)
    if (delta !== 0) {
      // setRowHeights 가 DOM 에 반영된 뒤 scrollTop 을 적용해야 한다.
      // queueMicrotask 로 Solid 의 spacer 높이 갱신이 끝날 때까지 기다리고,
      // container.scrollHeight 읽기로 브라우저 레이아웃을 강제해 새 scrollHeight 로 클램프한다.
      queueMicrotask(() => {
        void container.scrollHeight // 브라우저가 새 spacer 높이를 레이아웃에 반영하도록 강제
        container.scrollTop = top + delta
        setScrollTop(container.scrollTop)
      })
    }
  })
  onCleanup(() => rowRO.disconnect())

  // 폭·모드·파일·줄 바꿈이 바뀌면 지난 실측은 맞지 않는다 — 비우고 그려진 행을 다시 잰다
  // (observe 는 처음 한 번 바로 알려 준다)
  function remeasure() {
    // 초기화 전 읽던 위치(최상단 행 + 행 내 오프셋)를 저장한다.
    // 모든 행이 LINE_H 로 돌아간 뒤에도 같은 위치로 복원할 수 있다.
    const prevOffsets = offsets()
    const prevTop = container.scrollTop
    const anchorIdx = indexAtScrollTop(prevOffsets, prevTop)
    const anchorOffset = prevTop - (prevOffsets[anchorIdx] ?? 0)

    setRowHeights(new Map())
    setCodeCols(null)
    // setter 호출 뒤 offsets() 는 모두 LINE_H 기반으로 동기 재계산됐다.
    const restoredTop = (offsets()[anchorIdx] ?? 0) + anchorOffset
    container.scrollTop = restoredTop
    setScrollTop(container.scrollTop)

    rowRO.disconnect()
    if (props.wrap) for (const el of rowEls.keys()) rowRO.observe(el)
  }
  createEffect(
    () => [props.wrap, props.mode, props.rows, width()] as const,
    () => remeasure(),
  )

  // 행을 만드는 렌더 scope 에서 정리를 등록하고, ref 는 DOM 을 기록만 한다(observeBlock 과 같은 이유)
  function trackRow(line: DiffRow | SplitRow) {
    let node: HTMLElement | undefined
    onCleanup(() => {
      if (!node) return
      rowEls.delete(node)
      rowRO.unobserve(node)
    })
    return (el: HTMLDivElement) => {
      node = el
      rowEls.set(el, rowKey(line))
      if (props.wrap) rowRO.observe(el)
    }
  }

  // ── 행 렌더러 ─────────────────────────────────────────────────────────────

  const lineNumber = (row: DiffRow, n: number | null, side: "old" | "new") => {
    // 롱프레스 전용 속성 — 일반 click 위임은 읽지 않고, input-root 의 롱프레스 타이머만 읽는다.
    // 클릭·Shift+클릭은 onClick 에서만 선택을 처리하고 composer 를 열지 않는다.
    // -webkit-touch-callout: none 은 changes.css 의 .ln 규칙에서 설정한다.
    const lp =
      n !== null && props.currentFilePath
        ? {
            "data-gesture": "long-press",
            ...longAct({ type: "lineAction", file: props.currentFilePath, line: n, side }),
          }
        : {}
    return (
      <span
        class="ln"
        {...lp}
        onClick={(e) => {
          e.stopPropagation()
          props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {n ?? ""}
      </span>
    )
  }

  // + 를 누른 채 다른 줄로 끌면 범위가 늘어나고, 놓을 때 composer 가 열린다 (GitHub 와 같은 동작)
  let dragAnchor: string | null = null
  const endDrag = () => {
    if (dragAnchor === null) return
    dragAnchor = null
    props.onCommentPill()
  }
  window.addEventListener("mouseup", endDrag)
  onCleanup(() => window.removeEventListener("mouseup", endDrag))

  const plusBtn = (row: DiffRow) => (
    <button
      type="button"
      class="dl-plus"
      aria-label={`Comment on line ${row.newLine ?? row.oldLine}`}
      // 터치: input-root 가 long-press 를 인식해 후속 click 을 삼키고,
      // ChangesView 의 로컬 포인터 리스너가 onPlusClick 을 호출한다
      data-gesture="long-press"
      data-rowid={row.id}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) {
          props.onPlusClick(row.id, true)
          return
        }
        dragAnchor = row.id
        props.onSelectRange(row.id, row.id)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      +
    </button>
  )

  const dragOver = (row: DiffRow) => {
    if (dragAnchor !== null) props.onSelectRange(dragAnchor, row.id)
  }

  const fullRow = (row: DiffRow, top: () => number, isSplit: boolean) => {
    if (row.kind === "hunk") {
      return (
        <div
          class={`dl hunk${isSplit ? " split" : ""}`}
          style={{ top: `${top()}px` }}
          ref={trackRow(row)}
        >
          <span>{row.text}</span>
          <For each={props.hunkActions(row.hunk ?? "")}>
            {(a) => (
              <button
                type="button"
                class="btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={a.run}
              >
                {a.label}
              </button>
            )}
          </For>
        </div>
      )
    }
    if (row.kind === "expand") {
      return (
        <div
          class="dl expand"
          style={{ top: `${top()}px` }}
          ref={trackRow(row)}
          onClick={() => props.onExpand(row.id)}
        >
          {row.text}
        </div>
      )
    }
    return (
      <div class={`dl ${KIND_CLASS[row.kind]}`} style={{ top: `${top()}px` }} ref={trackRow(row)}>
        {row.text}
      </div>
    )
  }

  const unifiedRow = (row: DiffRow, top: () => number) => {
    if (row.kind !== "add" && row.kind !== "del" && row.kind !== "context") {
      return fullRow(row, top, false)
    }
    return (
      <div
        class={["dl", KIND_CLASS[row.kind], { sel: props.selected.has(row.id) }]}
        style={{ top: `${top()}px` }}
        ref={trackRow(row)}
        onMouseEnter={() => dragOver(row)}
        onClick={(e) => {
          if (!window.getSelection()?.toString()) props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {lineNumber(row, row.oldLine, "old")}
        {lineNumber(row, row.newLine, "new")}
        <span class="mk">{row.marker}</span>
        {plusBtn(row)}
        <Code row={row} ranges={ranges()} />
      </div>
    )
  }

  const half = (row: DiffRow | null, lr: "l" | "r") => {
    if (!row) return <div class={`dh dh-${lr} empty`} />
    const kind = row.kind === "context" ? "ctx" : KIND_CLASS[row.kind]
    return (
      <div
        class={["dh", `dh-${lr}`, kind, { sel: props.selected.has(row.id) }]}
        onMouseEnter={() => dragOver(row)}
        onClick={(e) => {
          if (!window.getSelection()?.toString()) props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {lineNumber(row, lr === "l" ? row.oldLine : row.newLine, lr === "l" ? "old" : "new")}
        <span class="mk">{row.kind === "context" ? " " : row.marker}</span>
        {plusBtn(row)}
        <span class="dh-code-clip">
          {/* 가로 offset 은 changes.css 가 --left/right-scroll-x 로 옮긴다 */}
          <span class="dh-code-inner">
            <Code row={row} ranges={ranges()} />
          </span>
        </span>
      </div>
    )
  }

  const splitRow = (r: SplitRow, top: () => number) =>
    r.full ? (
      fullRow(r.full, top, true)
    ) : (
      <div class="dl split" style={{ top: `${top()}px` }} ref={trackRow(r)}>
        {half(r.left, "l")}
        {half(r.right, "r")}
      </div>
    )

  // ── 블록 항목 렌더러 ───────────────────────────────────────────────────────

  const composerBlock = (top: () => number) => (
    <div class="dv-block" style={{ top: `${top()}px` }} ref={observeBlock("composer")}>
      <div class="dv-composer">
        <span class="dv-composer-loc">{props.composerLabel}</span>
        <textarea
          class="field"
          ref={props.composerRef}
          value={props.composerText}
          onInput={(e) => props.onComposerInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              props.onComposerSubmit()
            } else if (e.key === "Escape") {
              e.preventDefault()
              props.onComposerCancel()
            }
          }}
          placeholder="Review comment — ⌘/Ctrl+Enter to add, Esc to cancel"
        />
        <div class="dv-composer-row">
          <button type="button" class="btn" onClick={props.onComposerCancel}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={!props.composerText.trim()}
            onClick={props.onComposerSubmit}
          >
            Add to review
          </button>
        </div>
      </div>
    </div>
  )

  const cardBlock = (ic: InlineComment, top: () => number) => {
    const { comment, index: queueIndex } = ic
    const rangeLabel =
      comment.side === "file"
        ? "Whole file"
        : comment.fromLine === comment.toLine
          ? `L${comment.fromLine}`
          : `L${comment.fromLine}–${comment.toLine}`
    return (
      <div class="dv-block" style={{ top: `${top()}px` }} ref={observeBlock(blockKey(ic))}>
        <div class="dv-card">
          <div class="dv-card-loc">{rangeLabel}</div>
          <div class="dv-card-text">{comment.text}</div>
          <div class="dv-card-row">
            <button
              type="button"
              class="btn btn-quiet"
              onClick={() => props.onEditComment(queueIndex)}
            >
              Edit
            </button>
            <button
              type="button"
              class="btn btn-quiet"
              onClick={() => props.onDeleteComment(queueIndex)}
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── 선택 pill 위치 ────────────────────────────────────────────────────────

  const pillTop = createMemo((): number | null => {
    if (!props.sel || props.composerAnchor !== null) return null
    const lastId = selectionLastRowId(props.sel, props.rows)
    if (!lastId) return null
    const itemIdx = rowIdToItemIndex().get(lastId)
    if (itemIdx === undefined) return null
    return offsets()[itemIdx + 1] ?? null
  })

  // ── 렌더 ──────────────────────────────────────────────────────────────────

  return (
    <div
      class="dv"
      data-wrap={props.wrap ? "" : undefined}
      style={{
        // split 가로 scroll offset — CSS 가 .dh-l/.dh-r .dh-code-inner 에 transform 을 적용
        "--left-scroll-x": props.mode === "split" ? `${leftScrollX()}px` : "0px",
        "--right-scroll-x": props.mode === "split" ? `${rightScrollX()}px` : "0px",
      }}
      ref={(el) => {
        container = el
      }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onWheel={onWheel}
    >
      <div style={{ height: `${totalHeight()}px`, position: "relative" }}>
        <For each={visible()}>
          {(it) => {
            const top = () => offsets()[positionOf().get(it) ?? 0] ?? 0
            if ("composer" in it) return composerBlock(top)
            if ("comment" in it) return cardBlock(it, top)
            if ("id" in it) return unifiedRow(it, top)
            return splitRow(it, top)
          }}
        </For>

        {/* 선택 행 아래 떠 있는 action pill */}
        <Show when={pillTop() !== null}>
          <div class="dv-pill" style={{ top: `${pillTop()}px` }}>
            <button type="button" class="btn" onClick={props.onCommentPill}>
              Comment
            </button>
            <button type="button" class="btn btn-quiet" onClick={props.onClearSel}>
              Clear
            </button>
          </div>
        </Show>
      </div>

      {/* split 모드 가로 스크롤바 */}
      <Show when={props.mode === "split"}>
        <div class="dv-scrollbars">
          <div
            class="dv-scrollbar"
            ref={(el) => {
              leftScrollEl = el
            }}
            onScroll={(e) => syncScrollX(e.currentTarget, "left")}
          >
            <div style={{ width: `${maxLeftChars() + 20}ch`, height: "1px" }} />
          </div>
          <div
            class="dv-scrollbar"
            ref={(el) => {
              rightScrollEl = el
            }}
            onScroll={(e) => syncScrollX(e.currentTarget, "right")}
          >
            <div style={{ width: `${maxRightChars() + 20}ch`, height: "1px" }} />
          </div>
        </div>
      </Show>
    </div>
  )
}
