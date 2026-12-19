// diff 행 모델 — client 와 highlight worker 가 함께 쓰므로 DOM·Bun API 없이 순수하게 둔다.
// my-git-changes 의 diff.js·search.js 포트

export type RowKind = "hunk" | "context" | "add" | "del" | "meta" | "truncated" | "expand"

export interface DiffPart {
  readonly text: string
  readonly changed: boolean
  // syntax 색 (mergeParts 이후)
  readonly color?: string
  readonly fontStyle?: number
  // 검색 하이라이트 (markMatches 이후)
  readonly match?: boolean
  readonly current?: boolean
}

export interface DiffRow {
  readonly id: string
  readonly kind: RowKind
  readonly oldLine: number | null
  readonly newLine: number | null
  readonly marker: "" | "+" | "-" | " "
  readonly text: string
  // `h:a:b:c:d` — 소속 hunk. 확장으로 드러난 줄도 자라 나온 hunk 의 id 를 갖는다
  readonly hunk: string | null
  readonly header: string | null
  readonly parts: readonly DiffPart[]
}

export interface SyntaxToken {
  readonly text: string
  readonly color?: string
  readonly fontStyle?: number
}

// Shiki language id — worker 가 필요한 grammar 만 불러온다
const EXTENSIONS: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  css: "css",
  scss: "scss",
  html: "html",
  htm: "html",
  vue: "vue",
  svelte: "svelte",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  fish: "fish",
  yml: "yaml",
  yaml: "yaml",
  md: "markdown",
  markdown: "markdown",
  rs: "rust",
  toml: "toml",
  go: "go",
  py: "python",
  rb: "ruby",
  lua: "lua",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  sql: "sql",
  xml: "xml",
  svg: "xml",
  graphql: "graphql",
  nix: "nix",
}

export function languageOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase()
  if (name === "dockerfile" || name.startsWith("dockerfile.") || name === "containerfile") {
    return "docker"
  }
  if ([".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile"].includes(name)) {
    return "shellscript"
  }
  if (name === "makefile") return "make"
  const dot = name.lastIndexOf(".")
  if (dot < 0) return null
  return EXTENSIONS[name.slice(dot + 1)] ?? null
}

const TRUNCATED_TEXT = "Diff truncated — more lines are not shown."
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/
const MAX_INLINE_CELLS = 16384
const MAX_INLINE_TOKENS = 256
const MAX_INLINE_LINE_LENGTH = 8192

const BOILERPLATE = [
  "diff --git ",
  "diff --no-index ",
  "index ",
  "--- ",
  "+++ ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "dissimilarity index ",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
]

function boilerplate(line: string): boolean {
  return BOILERPLATE.some((p) => line.startsWith(p))
}

type MutableRow = { -readonly [K in keyof DiffRow]: DiffRow[K] }
type MutablePart = { -readonly [K in keyof DiffPart]: DiffPart[K] }

function plainParts(text: string, changed = false): DiffPart[] {
  return text ? [{ text, changed }] : []
}

// 토큰 LCS 로 줄 안의 바뀐 부분을 찾는다. 토큰 수·행렬 크기에 상한을 두고, 넘으면 줄 전체를 바뀐 것으로 본다
function inlineParts(oldText: string, newText: string): [DiffPart[], DiffPart[]] {
  if (oldText === newText) return [plainParts(oldText), plainParts(newText)]
  if (oldText.length > MAX_INLINE_LINE_LENGTH || newText.length > MAX_INLINE_LINE_LENGTH) {
    return [plainParts(oldText, true), plainParts(newText, true)]
  }
  const pattern = /[\p{L}\p{M}\p{N}_$]+|\s+|[^\s\p{L}\p{M}\p{N}_$]/gu
  const oldTokens = oldText.match(pattern) ?? []
  const newTokens = newText.match(pattern) ?? []
  const n = oldTokens.length
  const m = newTokens.length
  if (n > MAX_INLINE_TOKENS || m > MAX_INLINE_TOKENS || (n + 1) * (m + 1) > MAX_INLINE_CELLS) {
    return [plainParts(oldText, true), plainParts(newText, true)]
  }
  const width = m + 1
  const matrix = new Uint16Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      matrix[i * width + j] =
        oldTokens[i] === newTokens[j]
          ? matrix[(i + 1) * width + j + 1]! + 1
          : Math.max(matrix[(i + 1) * width + j]!, matrix[i * width + j + 1]!)
    }
  }
  const oldSame = new Uint8Array(n)
  const newSame = new Uint8Array(m)
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (oldTokens[i] === newTokens[j]) {
      oldSame[i++] = 1
      newSame[j++] = 1
    } else if (matrix[(i + 1) * width + j]! >= matrix[i * width + j + 1]!) i++
    else j++
  }
  const spans = (tokens: string[], same: Uint8Array): DiffPart[] => {
    const result: MutablePart[] = []
    for (let k = 0; k < tokens.length; k++) {
      const changed = !same[k]
      const previous = result[result.length - 1]
      if (previous && previous.changed === changed) previous.text += tokens[k]
      else result.push({ text: tokens[k]!, changed })
    }
    return result
  }
  return [spans(oldTokens, oldSame), spans(newTokens, newSame)]
}

// 같은 hunk 안에서 del 줄 수와 add 줄 수가 같은 묶음만 줄끼리 짝지어 inline 변경을 표시한다
function markInlineChanges(rows: MutableRow[]): void {
  let work = 0
  for (let i = 0; i < rows.length; ) {
    if (rows[i]!.kind !== "del") {
      i++
      continue
    }
    const begin = i
    const hunk = rows[i]!.hunk
    while (i < rows.length && rows[i]!.kind === "del" && rows[i]!.hunk === hunk) i++
    const plus = i
    while (i < rows.length && rows[i]!.kind === "add" && rows[i]!.hunk === hunk) i++
    if (plus === i || plus - begin !== i - plus) continue
    for (let j = 0; j < plus - begin; j++) {
      const oldRow = rows[begin + j]!
      const newRow = rows[plus + j]!
      work += Math.min(MAX_INLINE_CELLS, (oldRow.text.length + 1) * (newRow.text.length + 1))
      const [oldParts, newParts] =
        work > 1_000_000
          ? [plainParts(oldRow.text, true), plainParts(newRow.text, true)]
          : inlineParts(oldRow.text, newRow.text)
      oldRow.parts = oldParts
      newRow.parts = newParts
    }
  }
}

/**
 * git unified patch 를 행으로 나눈다. 파일 boilerplate 는 빼고 binary 안내·no-newline 표시는 meta 로 남긴다.
 * maxRows 를 넘으면 그 뒤에 truncated 행 하나를 덧붙인다.
 */
export function parseDiff(patch: string, maxRows = 5000): DiffRow[] {
  if (!patch) return []
  const limit = Math.max(0, Math.floor(maxRows))
  const rows: MutableRow[] = []
  let offset = 0
  let sourceLine = 0
  let oldLine = 0
  let newLine = 0
  let oldLeft = 0
  let newLeft = 0
  let hunk: string | null = null
  let header: string | null = null
  let truncated = false
  while (offset < patch.length) {
    const end = patch.indexOf("\n", offset)
    const line = end < 0 ? patch.slice(offset) : patch.slice(offset, end)
    offset = end < 0 ? patch.length : end + 1
    const sourceId = sourceLine++
    const match = HUNK_HEADER.exec(line)
    let kind: RowKind
    let marker: DiffRow["marker"] = ""
    let body = line
    let oldNumber: number | null = null
    let newNumber: number | null = null
    if (match) {
      hunk = `h:${match[1]}:${match[2] ?? "1"}:${match[3]}:${match[4] ?? "1"}`
      header = line
      oldLine = Number(match[1])
      newLine = Number(match[3])
      oldLeft = Number(match[2] ?? 1)
      newLeft = Number(match[4] ?? 1)
      kind = "hunk"
    } else if (hunk && line[0] === "-" && oldLeft > 0) {
      kind = "del"
      marker = "-"
      body = line.slice(1)
      oldNumber = oldLine++
      oldLeft--
    } else if (hunk && line[0] === "+" && newLeft > 0) {
      kind = "add"
      marker = "+"
      body = line.slice(1)
      newNumber = newLine++
      newLeft--
    } else if (hunk && line[0] === " " && oldLeft > 0 && newLeft > 0) {
      kind = "context"
      marker = " "
      body = line.slice(1)
      oldNumber = oldLine++
      newNumber = newLine++
      oldLeft--
      newLeft--
    } else if (!line || boilerplate(line)) {
      continue
    } else {
      // no-newline 표시는 줄 수를 다 쓴 뒤에도 그 hunk 에 속한다
      kind = "meta"
    }
    if (rows.length >= limit) {
      truncated = true
      break
    }
    rows.push({
      id: `row:${sourceId}`,
      kind,
      oldLine: oldNumber,
      newLine: newNumber,
      marker,
      text: body,
      hunk,
      header,
      parts: plainParts(body),
    })
  }
  if (truncated) rows.push(truncatedRow(sourceLine))
  markInlineChanges(rows)
  return rows
}

export function truncatedRow(at: number | string): DiffRow {
  return {
    id: `row:truncated:${at}`,
    kind: "truncated",
    oldLine: null,
    newLine: null,
    marker: "",
    text: TRUNCATED_TEXT,
    hunk: null,
    header: null,
    parts: plainParts(TRUNCATED_TEXT),
  }
}

// ── context expansion ────────────────────────────────────────────────────────

export const EXPAND_STEP = 20

export interface Expand {
  readonly up: number
  readonly down: number
}

// 파일 전체 diff(-U999999)의 변경 없는 줄 — old 줄 번호로 찾는다
export function contextByOldLine(rows: readonly DiffRow[]): Map<number, DiffRow> {
  const lines = new Map<number, DiffRow>()
  for (const row of rows)
    if (row.kind === "context" && row.oldLine !== null) lines.set(row.oldLine, row)
  return lines
}

/**
 * hunk 사이 숨은 줄에 expander 행을 넣고, 이미 펼친 줄을 채운다. 펼친 줄은 자라 나온 hunk 에 붙는다:
 * 위로 펼치면 header 바로 뒤, 아래로 펼치면 hunk 끝. `full` 은 전체 diff 를 읽기 전엔 null 이라 expander 만 보인다.
 * hunk `-a,b` 는 a-1 까지와 a+b 부터를 숨긴다 (b = 0 이면 a 와 a+1).
 */
export function expandRows(
  base: readonly DiffRow[],
  expand: ReadonlyMap<string, Expand>,
  full: ReadonlyMap<number, DiffRow> | null,
): DiffRow[] {
  const heads = base
    .filter((row) => row.kind === "hunk")
    .map((row) => {
      const [a, b, c, d] = String(row.hunk).split(":").slice(1).map(Number) as [
        number,
        number,
        number,
        number,
      ]
      return {
        id: String(row.hunk),
        upEnd: b === 0 ? a : a - 1,
        downStart: b === 0 ? a + 1 : a + b,
        whole: (a === 0 && b === 0) || (c === 0 && d === 0),
      }
    })
  if (heads.length === 0) return [...base]
  const position = new Map(heads.map((head, i) => [head.id, i]))
  const out: DiffRow[] = []
  const expander = (id: string, text: string) =>
    out.push({
      id,
      kind: "expand",
      oldLine: null,
      newLine: null,
      marker: "",
      text,
      hunk: null,
      header: null,
      parts: [],
    })
  const reveal = (from: number, count: number, hunk: string) => {
    for (let old = from; old < from + count; old++) {
      const row = full?.get(old)
      if (row) out.push({ ...row, id: `x:${old}`, hunk })
    }
  }
  const last = base[base.length - 1]
  const tail = last?.kind === "truncated" ? last : null
  for (const row of tail ? base.slice(0, -1) : base) {
    if (row.kind !== "hunk") {
      out.push(row)
      continue
    }
    const i = position.get(String(row.hunk)) ?? 0
    const head = heads[i]!
    const prev = i > 0 ? heads[i - 1]! : null
    const first = prev ? prev.downStart : 1
    const total = Math.max(0, head.upEnd - first + 1)
    const below = prev ? Math.min(expand.get(prev.id)?.down ?? 0, total) : 0
    const above = Math.min(expand.get(head.id)?.up ?? 0, total - below)
    const hidden = total - below - above
    if (prev) reveal(first, below, prev.id)
    if (hidden > EXPAND_STEP && prev)
      expander(`expand:down:${prev.id}`, `↓ Show ${EXPAND_STEP} lines`)
    if (hidden > 0) {
      expander(
        `expand:up:${head.id}`,
        hidden <= EXPAND_STEP
          ? `↕ Show ${hidden} hidden lines`
          : `↑ Show ${EXPAND_STEP} lines · ${hidden} hidden`,
      )
    }
    out.push(row)
    reveal(head.upEnd - above + 1, above, head.id)
  }
  const lastHead = heads[heads.length - 1]!
  // 잘린 diff 나 추가·삭제 파일은 마지막 hunk 아래에 드러낼 것이 없다
  if (!tail && !lastHead.whole) {
    const below = expand.get(lastHead.id)?.down ?? 0
    reveal(lastHead.downStart, below, lastHead.id)
    let end = 0
    if (full) for (const old of full.keys()) if (old > end) end = old
    const hidden = full ? end - (lastHead.downStart + below) + 1 : null
    if (hidden === null) expander(`expand:down:${lastHead.id}`, `↓ Show ${EXPAND_STEP} lines`)
    else if (hidden > 0) {
      expander(
        `expand:down:${lastHead.id}`,
        hidden <= EXPAND_STEP
          ? `↓ Show ${hidden} hidden lines`
          : `↓ Show ${EXPAND_STEP} lines · ${hidden} hidden`,
      )
    }
  }
  if (tail) out.push(tail)
  return out
}

// ── hunk 단위 stage/unstage ─────────────────────────────────────────────────

/**
 * 한 파일 patch 에서 파일 header 와 지정한 hunk 하나만 남긴다 — `git apply --cached [-R]` 입력용.
 * hunk id 는 parseDiff 가 붙인 `h:a:b:c:d` 다.
 */
export function hunkPatch(patch: string, hunk: string): string {
  const lines = patch.split("\n")
  if (lines[lines.length - 1] === "") lines.pop()
  const out: string[] = []
  let inHunks = false
  let taking = false
  for (const line of lines) {
    const match = HUNK_HEADER.exec(line)
    if (match) {
      inHunks = true
      taking = `h:${match[1]}:${match[2] ?? "1"}:${match[3]}:${match[4] ?? "1"}` === hunk
    }
    if (!inHunks || taking) out.push(line)
  }
  return `${out.join("\n")}\n`
}

// ── split view ───────────────────────────────────────────────────────────────

export interface SplitRow {
  readonly left: DiffRow | null
  readonly right: DiffRow | null
  // hunk·meta·expand·truncated 처럼 양쪽에 걸친 행
  readonly full: DiffRow | null
}

// context 는 양쪽에, 연속된 del 묶음과 그 뒤 add 묶음은 줄끼리 나란히 둔다
export function splitRows(rows: readonly DiffRow[]): SplitRow[] {
  const out: SplitRow[] = []
  for (let i = 0; i < rows.length; ) {
    const row = rows[i]!
    if (row.kind === "context") {
      out.push({ left: row, right: row, full: null })
      i++
      continue
    }
    if (row.kind !== "del" && row.kind !== "add") {
      out.push({ left: null, right: null, full: row })
      i++
      continue
    }
    const dels: DiffRow[] = []
    const adds: DiffRow[] = []
    while (i < rows.length && rows[i]!.kind === "del") dels.push(rows[i++]!)
    while (i < rows.length && rows[i]!.kind === "add") adds.push(rows[i++]!)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      out.push({ left: dels[k] ?? null, right: adds[k] ?? null, full: null })
    }
  }
  return out
}

// ── syntax 병합 ──────────────────────────────────────────────────────────────

// inline 변경 경계와 Shiki 토큰 경계를 합친다. 오프셋은 UTF-16 길이 기준이고 원문 글자는 잃지 않는다
export function mergeParts(
  parts: readonly DiffPart[],
  syntax: readonly SyntaxToken[] | null | undefined,
): DiffPart[] {
  if (!syntax || syntax.length === 0) return parts.map(({ text, changed }) => ({ text, changed }))
  const result: MutablePart[] = []
  let partIndex = 0
  let tokenIndex = 0
  let partOffset = 0
  let tokenOffset = 0
  while (partIndex < parts.length) {
    const part = parts[partIndex]!
    if (partOffset >= part.text.length) {
      partIndex++
      partOffset = 0
      continue
    }
    while (tokenIndex < syntax.length && tokenOffset >= syntax[tokenIndex]!.text.length) {
      tokenIndex++
      tokenOffset = 0
    }
    const token = syntax[tokenIndex]
    const length = token
      ? Math.min(part.text.length - partOffset, token.text.length - tokenOffset)
      : part.text.length - partOffset
    const text = part.text.slice(partOffset, partOffset + length)
    const color = token?.color
    const fontStyle = token?.fontStyle ?? 0
    const previous = result[result.length - 1]
    if (
      previous &&
      previous.changed === part.changed &&
      previous.color === color &&
      previous.fontStyle === fontStyle
    ) {
      previous.text += text
    } else result.push({ text, changed: part.changed, color, fontStyle })
    partOffset += length
    if (token) tokenOffset += length
  }
  return result
}

// ── 검색 ─────────────────────────────────────────────────────────────────────

export interface Match {
  readonly rowId: string
  readonly start: number
  readonly end: number
}

/** 코드 행(add·del·context)에서 겹치지 않는 모든 occurrence. smartcase: 대문자가 있으면 대소문자 구분 */
export function findMatches(rows: readonly DiffRow[], query: string): Match[] {
  if (!query) return []
  const sensitive = query !== query.toLowerCase()
  const needle = sensitive ? query : query.toLowerCase()
  const matches: Match[] = []
  for (const row of rows) {
    if ((row.kind !== "add" && row.kind !== "del" && row.kind !== "context") || !row.text) continue
    const haystack = sensitive ? row.text : row.text.toLowerCase()
    for (
      let at = haystack.indexOf(needle);
      at !== -1;
      at = haystack.indexOf(needle, at + needle.length)
    ) {
      matches.push({ rowId: row.id, start: at, end: at + needle.length })
    }
  }
  return matches
}

/** 검색 범위마다 part 를 잘라 match·current 를 붙인다. part 의 다른 필드(색·changed)는 유지 */
export function markMatches(
  parts: readonly DiffPart[],
  ranges: readonly { start: number; end: number; current?: boolean }[],
): DiffPart[] {
  if (ranges.length === 0) return [...parts]
  const out: DiffPart[] = []
  let offset = 0
  for (const part of parts) {
    const from = offset
    const to = offset + part.text.length
    let cut = from
    for (const range of ranges) {
      if (range.end <= from || range.start >= to) continue
      const start = Math.max(range.start, from)
      const end = Math.min(range.end, to)
      if (start > cut) out.push({ ...part, text: part.text.slice(cut - from, start - from) })
      out.push({
        ...part,
        text: part.text.slice(start - from, end - from),
        match: true,
        current: Boolean(range.current),
      })
      cut = end
    }
    if (cut < to) out.push({ ...part, text: part.text.slice(cut - from) })
    offset = to
  }
  return out
}
