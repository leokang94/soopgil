// diff 행 렌더러 — unified/split, 고정 행 높이 virtualization.
// 행 DOM 은 화면 index 로 재사용하므로 행 데이터가 바뀌면 keyed 로 다시 만든다
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  type DiffPart,
  type DiffRow,
  type Match,
  markMatches,
  mergeParts,
  type SplitRow,
  type SyntaxToken,
  splitRows,
} from "../../shared/diff.ts"

export const LINE_H = 20
const OVERSCAN = 20

export interface HunkAction {
  readonly label: string
  readonly run: () => void
}

export interface DiffViewProps {
  readonly rows: readonly DiffRow[]
  readonly mode: "unified" | "split"
  readonly tokens: ReadonlyMap<string, readonly SyntaxToken[]>
  readonly selected: ReadonlySet<string>
  readonly matches: readonly Match[]
  readonly currentMatch: number
  readonly hunkActions: (hunk: string) => readonly HunkAction[]
  readonly onLineClick: (rowId: string, shift: boolean) => void
  readonly onExpand: (rowId: string) => void
  // 이 행이 보이도록 스크롤 — n 이 바뀔 때마다 다시 적용한다
  readonly reveal: { readonly rowId: string; readonly n: number } | null
  readonly ref?: (el: HTMLDivElement) => void
}

type Ranges = ReadonlyMap<string, { start: number; end: number; current: boolean }[]>

function Code(props: {
  row: DiffRow
  tokens: ReadonlyMap<string, readonly SyntaxToken[]>
  ranges: Ranges
}) {
  const parts = createMemo((): DiffPart[] => {
    const merged = mergeParts(props.row.parts, props.tokens.get(props.row.id))
    return markMatches(merged, props.ranges.get(props.row.id) ?? [])
  })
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
            style={{
              color: p.match ? undefined : p.color,
              "font-style": p.fontStyle && p.fontStyle & 1 ? "italic" : undefined,
              "font-weight": p.fontStyle && p.fontStyle & 2 ? "bold" : undefined,
            }}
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

export function DiffView(props: DiffViewProps) {
  let container!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [height, setHeight] = createSignal(600)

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
  const count = () => split()?.length ?? props.rows.length

  // 화면 index → row id (reveal 용)
  const indexOf = createMemo(() => {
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

  const ranges = createMemo((): Ranges => {
    const map = new Map<string, { start: number; end: number; current: boolean }[]>()
    props.matches.forEach((m, i) => {
      const list = map.get(m.rowId) ?? []
      list.push({ start: m.start, end: m.end, current: i === props.currentMatch })
      map.set(m.rowId, list)
    })
    return map
  })

  createEffect(
    () => props.reveal,
    (reveal) => {
      if (!reveal) return
      const idx = indexOf().get(reveal.rowId)
      if (idx === undefined) return
      const top = idx * LINE_H
      if (
        top < container.scrollTop ||
        top + LINE_H > container.scrollTop + container.clientHeight
      ) {
        container.scrollTop = Math.max(0, top - container.clientHeight / 3)
        setScrollTop(container.scrollTop)
      }
    },
  )

  const visible = createMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop() / LINE_H) - OVERSCAN)
    const end = Math.min(count(), Math.ceil((scrollTop() + height()) / LINE_H) + OVERSCAN)
    const out: number[] = []
    for (let i = start; i < end; i++) out.push(i)
    return out
  })

  const lineNumber = (row: DiffRow, n: number | null) => (
    // 줄 번호를 눌러도 선택된다 — 코드 텍스트는 드래그 복사를 위해 남겨 둔다
    <span class="ln" onClick={(e) => props.onLineClick(row.id, e.shiftKey)}>
      {n ?? ""}
    </span>
  )

  const fullRow = (row: DiffRow, top: number, split: boolean) => {
    if (row.kind === "hunk") {
      return (
        <div class={`dl hunk${split ? " split" : ""}`} style={{ top: `${top}px` }}>
          <span>{row.text}</span>
          <For each={props.hunkActions(row.hunk ?? "")}>
            {(a) => (
              // 긴 줄 때문에 가로로 넓은 행에서 버튼이 focus 를 받으면 브라우저가 가로 스크롤해 줄 번호가 가려진다
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={a.run}>
                {a.label}
              </button>
            )}
          </For>
        </div>
      )
    }
    if (row.kind === "expand") {
      return (
        <div class="dl expand" style={{ top: `${top}px` }} onClick={() => props.onExpand(row.id)}>
          {row.text}
        </div>
      )
    }
    return (
      <div class={`dl ${KIND_CLASS[row.kind]}`} style={{ top: `${top}px` }}>
        {row.text}
      </div>
    )
  }

  const unifiedRow = (row: DiffRow, top: number) => {
    if (row.kind !== "add" && row.kind !== "del" && row.kind !== "context") {
      return fullRow(row, top, false)
    }
    return (
      <div
        class={["dl", KIND_CLASS[row.kind], { sel: props.selected.has(row.id) }]}
        style={{ top: `${top}px` }}
        onClick={(e) => {
          // 드래그로 텍스트를 고른 경우는 줄 선택으로 보지 않는다
          if (!window.getSelection()?.toString()) props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {lineNumber(row, row.oldLine)}
        {lineNumber(row, row.newLine)}
        <span class="mk">{row.marker}</span>
        <Code row={row} tokens={props.tokens} ranges={ranges()} />
      </div>
    )
  }

  const half = (row: DiffRow | null, side: "left" | "right") => {
    if (!row) return <div class="dh empty" />
    const kind = row.kind === "context" ? "ctx" : KIND_CLASS[row.kind]
    return (
      <div
        class={["dh", kind, { sel: props.selected.has(row.id) }]}
        onClick={(e) => {
          if (!window.getSelection()?.toString()) props.onLineClick(row.id, e.shiftKey)
        }}
      >
        {lineNumber(row, side === "left" ? row.oldLine : row.newLine)}
        <span class="mk">{row.kind === "context" ? " " : row.marker}</span>
        <Code row={row} tokens={props.tokens} ranges={ranges()} />
      </div>
    )
  }

  const splitRow = (r: SplitRow, top: number) =>
    r.full ? (
      fullRow(r.full, top, true)
    ) : (
      <div class="dl split" style={{ top: `${top}px` }}>
        {half(r.left, "left")}
        {half(r.right, "right")}
      </div>
    )

  return (
    <div
      class="dv"
      ref={(el) => {
        container = el
        props.ref?.(el)
      }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: `${count() * LINE_H}px`, position: "relative" }}>
        <For each={visible()}>
          {(i: number) => {
            const item = () => split()?.[i] ?? props.rows[i]
            return (
              <Show when={item()} keyed>
                {(it) => ("kind" in it ? unifiedRow(it, i * LINE_H) : splitRow(it, i * LINE_H))}
              </Show>
            )
          }}
        </For>
      </div>
    </div>
  )
}
