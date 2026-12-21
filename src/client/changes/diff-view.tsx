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
import { computeOffsets, revealScrollTop, visibleRange } from "../../shared/difflayout.ts"
import {
  commentAnchorRowId,
  type ReviewComment,
  type Selection,
  selectionLastRowId,
} from "../../shared/review.ts"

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
  readonly selected: ReadonlySet<string>
  readonly matches: readonly Match[]
  readonly currentMatch: number
  readonly hunkActions: (hunk: string) => readonly HunkAction[]
  readonly onLineClick: (rowId: string, shift: boolean) => void
  readonly onExpand: (rowId: string) => void
  readonly reveal: { readonly rowId: string; readonly n: number } | null
  readonly ref?: (el: HTMLDivElement) => void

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
}

// ── layout item types ────────────────────────────────────────────────────────

// 화면 항목은 원래 데이터 객체 그대로 쓴다 — <For> 가 참조로 DOM 을 재사용하므로
// composer 가 열리거나 블록 높이가 바뀌어 위치가 밀려도 textarea·행 DOM 이 다시 만들어지지 않는다
const COMPOSER = { composer: true } as const
type Entry = DiffRow | SplitRow | typeof COMPOSER | InlineComment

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

  createEffect(
    () => null,
    () => {
      setHeight(container.clientHeight)
      const ro = new ResizeObserver(() => setHeight(container.clientHeight))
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

  // 각 항목의 높이 — 코드 행은 LINE_H, 블록은 실측값(없으면 추정치)
  const heights = createMemo((): readonly number[] => {
    const measured = blockHeights()
    return entries().map((entry) => {
      if (entry === COMPOSER) return measured.get("composer") ?? COMPOSER_INIT_H
      if ("comment" in entry) return measured.get(blockKey(entry)) ?? CARD_INIT_H
      return LINE_H
    })
  })

  const offsets = createMemo(() => computeOffsets(heights()))
  const totalHeight = () => offsets().at(-1) ?? 0

  const visible = createMemo((): readonly Entry[] => {
    const [start, end] = visibleRange(offsets(), scrollTop(), height(), OVERSCAN_PX)
    return entries().slice(start, end)
  })

  const positionOf = createMemo(() => new Map(entries().map((entry, i) => [entry, i])))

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
    if (props.mode !== "split") return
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

  // ── 행 렌더러 ─────────────────────────────────────────────────────────────

  const lineNumber = (row: DiffRow, n: number | null) => (
    <span
      class="ln"
      onClick={(e) => {
        e.stopPropagation()
        props.onLineClick(row.id, e.shiftKey)
      }}
    >
      {n ?? ""}
    </span>
  )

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
        <div class={`dl hunk${isSplit ? " split" : ""}`} style={{ top: `${top()}px` }}>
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
        <div class="dl expand" style={{ top: `${top()}px` }} onClick={() => props.onExpand(row.id)}>
          {row.text}
        </div>
      )
    }
    return (
      <div class={`dl ${KIND_CLASS[row.kind]}`} style={{ top: `${top()}px` }}>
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
        onMouseEnter={() => dragOver(row)}
        onClick={(e) => {
          if (!window.getSelection()?.toString()) props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {lineNumber(row, row.oldLine)}
        {lineNumber(row, row.newLine)}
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
        {lineNumber(row, lr === "l" ? row.oldLine : row.newLine)}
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
      <div class="dl split" style={{ top: `${top()}px` }}>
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
      style={{
        // split 가로 scroll offset — CSS 가 .dh-l/.dh-r .dh-code-inner 에 transform 을 적용
        "--left-scroll-x": props.mode === "split" ? `${leftScrollX()}px` : "0px",
        "--right-scroll-x": props.mode === "split" ? `${rightScrollX()}px` : "0px",
      }}
      ref={(el) => {
        container = el
        props.ref?.(el)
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
