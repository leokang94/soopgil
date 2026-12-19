// highlight worker 의 client 쪽 — diff 행을 old/new stream 으로 나눠 보내고 행 id 별 token 으로 돌려받는다
import type { DiffRow, SyntaxToken } from "../shared/diff.ts"

export interface HighlightRequest {
  readonly id: number
  readonly lang: string
  // 각 stream 은 연속된 줄 — grammar 상태가 stream 안에서만 이어진다
  readonly streams: readonly (readonly string[])[]
}

export interface HighlightResponse {
  readonly id: number
  // streams 와 같은 모양, 줄마다 token. language 를 지원하지 않으면 빈 배열
  readonly streams: readonly (readonly (readonly SyntaxToken[])[])[]
}

// 너무 긴 diff 는 앞부분만 칠한다 — 나머지는 plain 으로도 읽힌다
const MAX_ROWS = 4000

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, (r: HighlightResponse) => void>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./highlight.worker.ts", import.meta.url), { type: "module" })
    worker.onmessage = (e: MessageEvent<HighlightResponse>) => {
      pending.get(e.data.id)?.(e.data)
      pending.delete(e.data.id)
    }
  }
  return worker
}

/**
 * 행들을 hunk 별 old(context+del)·new(context+add) stream 으로 칠한다.
 * context 는 양쪽 모두에서 lex 해야 grammar 상태가 맞지만, 표시는 new 쪽 token 을 쓴다.
 */
export async function highlightRows(
  rows: readonly DiffRow[],
  lang: string,
): Promise<Map<string, readonly SyntaxToken[]>> {
  const streams: string[][] = []
  const owners: (string | null)[][] = []
  const limit = Math.min(rows.length, MAX_ROWS)
  for (let start = 0; start < limit; ) {
    const hunk = rows[start]!.hunk
    let stop = start + 1
    while (stop < limit && rows[stop]!.hunk === hunk) stop++
    if (hunk !== null) {
      for (const side of ["old", "new"] as const) {
        const lines: string[] = []
        const ids: (string | null)[] = []
        for (let i = start; i < stop; i++) {
          const row = rows[i]!
          const own = side === "old" ? row.kind === "del" : row.kind === "add"
          if (row.kind !== "context" && !own) continue
          lines.push(row.text)
          ids.push(side === "old" && row.kind === "context" ? null : row.id)
        }
        if (lines.length > 0) {
          streams.push(lines)
          owners.push(ids)
        }
      }
    }
    start = stop
  }
  const result = new Map<string, readonly SyntaxToken[]>()
  if (streams.length === 0) return result
  const id = nextId++
  const { promise, resolve } = Promise.withResolvers<HighlightResponse>()
  pending.set(id, resolve)
  getWorker().postMessage({ id, lang, streams } satisfies HighlightRequest)
  const response = await promise
  response.streams.forEach((lines, s) => {
    lines.forEach((tokens, i) => {
      const rowId = owners[s]?.[i]
      if (rowId) result.set(rowId, tokens)
    })
  })
  return result
}
