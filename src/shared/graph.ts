// 그래프 그리드의 단일 문자 심볼 (gg 호환)
export type Sym = "●" | "◆" | "│" | "─" | "╭" | "╰" | "╮" | "╯" | "├" | "┤" | "┬" | "┴" | "┼" | " "

// 그래프 그리드의 단일 셀
export interface Cell {
  readonly sym: Sym
  readonly color: number // -1 = 없음, 0..7
  // 세로로 관통하는 lane 이 가로·곡선 조각과 다른 lane 일 때 그 세로선의 색 (├ ┤ ┼)
  readonly vColor?: number
}

// 그래프 레이아웃 계산에 필요한 최소 커밋 인터페이스
export interface GraphCommit {
  readonly hash: string
  readonly parents: readonly string[]
  readonly date: number // Unix 초 (커미터 날짜)
}

// assignColumns 공개 반환 타입 (테스트용)
export interface PositionedCommit {
  readonly hash: string
  readonly col: number
  readonly row: number
}

// 그래프의 단일 커밋 항목 — 커밋 행과 커넥터 행을 묶는다
export interface GraphRow {
  readonly hash: string
  readonly col: number // 노드 레인 번호
  readonly color: number // 노드 색상 (0..7)
  readonly commit: readonly Cell[] // 커밋 행: 노드 심볼 + 패스스루 │
  readonly connector: readonly Cell[] // 커넥터 행: │ ╰ ─ ╮ ╯ ╭ ┼; 마지막 커밋은 빈 배열
}

// 완성된 그래프
export interface Graph {
  readonly rows: readonly GraphRow[]
  readonly width: number
}

// --- 최대 힙 (Kahn 알고리즘 우선순위 큐) ------------------------------------

// gg의 insertSorted/sortByDateDesc(삽입 정렬, O(n²))를 힙으로 대체
class MaxHeap<T> {
  private data: T[] = []

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.data.length
  }

  push(item: T): void {
    this.data.push(item)
    this.bubbleUp(this.data.length - 1)
  }

  pop(): T | undefined {
    if (this.data.length === 0) return undefined
    const top = this.data[0]!
    const last = this.data.pop()
    if (this.data.length > 0 && last !== undefined) {
      this.data[0] = last
      this.sinkDown(0)
    }
    return top
  }

  private bubbleUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.compare(this.data[i]!, this.data[p]!) > 0) {
        const tmp = this.data[i]!
        this.data[i] = this.data[p]!
        this.data[p] = tmp
        i = p
      } else {
        break
      }
    }
  }

  private sinkDown(i: number): void {
    const n = this.data.length
    for (;;) {
      let best = i
      const l = 2 * i + 1
      const r = 2 * i + 2
      if (l < n && this.compare(this.data[l]!, this.data[best]!) > 0) best = l
      if (r < n && this.compare(this.data[r]!, this.data[best]!) > 0) best = r
      if (best === i) break
      const tmp = this.data[i]!
      this.data[i] = this.data[best]!
      this.data[best] = tmp
      i = best
    }
  }
}

// --- 위상 정렬 ---------------------------------------------------------------

/**
 * gg TemporalTopoSort 포트: Kahn 알고리즘 + 날짜 내림차순 우선순위.
 * gg의 삽입 정렬(O(n²))을 최대 힙으로 대체해 O(n log n)으로 개선.
 */
export function temporalTopoSort<T extends GraphCommit>(commits: readonly T[]): T[] {
  if (commits.length === 0) return []

  // hash → 원본 배열 인덱스 (O(1) 조회)
  const hashToIdx = new Map<string, number>()
  for (let i = 0; i < commits.length; i++) {
    hashToIdx.set(commits[i]!.hash, i)
  }

  // 진입 차수: 집합 내에서 해당 커밋을 부모로 삼는 자식 수
  const inDegree = new Map<string, number>()
  for (const c of commits) {
    if (!inDegree.has(c.hash)) inDegree.set(c.hash, 0)
    for (const p of c.parents) {
      if (hashToIdx.has(p)) {
        inDegree.set(p, (inDegree.get(p) ?? 0) + 1)
      }
    }
  }

  // 진입 차수 0인 커밋(최신 팁들)을 힙에 넣는다.
  // 같은 날짜는 먼저 들어온 쪽이 먼저 나와야 gg(stable 삽입 정렬 + 뒤쪽 삽입)와 순서가 같다 —
  // rebase 로 committer date 가 같은 커밋이 흔해서 tie 순서가 곧 화면 순서다
  let seq = 0
  const heap = new MaxHeap<{ c: T; seq: number }>((a, b) => a.c.date - b.c.date || b.seq - a.seq)
  for (const c of commits) {
    if ((inDegree.get(c.hash) ?? 0) === 0) heap.push({ c, seq: seq++ })
  }

  const result: T[] = []
  const processed = new Set<string>()

  while (heap.size > 0) {
    const current = heap.pop()!.c
    if (processed.has(current.hash)) continue
    processed.add(current.hash)
    result.push(current)

    for (const parentHash of current.parents) {
      const idx = hashToIdx.get(parentHash)
      if (idx === undefined) continue
      const newDeg = (inDegree.get(parentHash) ?? 1) - 1
      inDegree.set(parentHash, newDeg)
      if (newDeg === 0) heap.push({ c: commits[idx] as T, seq: seq++ })
    }
  }

  // 사이클이나 단절된 커밋은 원본 순서 그대로 추가
  for (const c of commits) {
    if (!processed.has(c.hash)) result.push(c as T)
  }

  return result
}

// --- 열 배정 ----------------------------------------------------------------

// 내부용 위치 정보 (parents 포함)
interface InternalPC {
  hash: string
  col: number
  row: number
  parents: readonly string[]
}

// vacant 배열에 이진 탐색으로 삽입 (오름차순 정렬 유지)
function insertVacant(vacant: number[], col: number): void {
  let lo = 0
  let hi = vacant.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (vacant[mid]! < col) lo = mid + 1
    else hi = mid
  }
  vacant.splice(lo, 0, col)
}

/**
 * gg AssignColumns 포트: 각 커밋에 레인(열)을 배정한다.
 * - 첫 번째 부모는 같은 열을 계승 (직선)
 * - 머지 부모는 별도 열
 * - 빈 열은 Map으로 O(1) 조회 (gg의 findLane/isReserved O(n) 선형 탐색 대체)
 */
function assignColumnsInternal(sorted: readonly GraphCommit[]): InternalPC[] {
  if (sorted.length === 0) return []

  const lanes: string[] = [] // lanes[col] = 그 레인을 예약한 hash ("" = 빈 레인)
  const laneIdx = new Map<string, number>() // hash → 열 번호
  const vacant: number[] = [] // 빈 열 인덱스 (오름차순 정렬)

  const result: InternalPC[] = []

  for (let rowIdx = 0; rowIdx < sorted.length; rowIdx++) {
    const c = sorted[rowIdx]!

    // 이미 예약된 열이 있으면 그걸 쓴다
    let col: number
    const existing = laneIdx.get(c.hash)
    if (existing !== undefined) {
      col = existing
      // 이 커밋은 처리됨 → laneIdx에서 제거 (곧 fp 또는 ""로 덮어씀)
      laneIdx.delete(c.hash)
    } else {
      // 가장 왼쪽 빈 열 또는 새 열 (gg nextVacant 동작과 동일)
      if (vacant.length > 0) {
        col = vacant.shift()!
      } else {
        col = lanes.length
        lanes.push("")
      }
    }

    // 첫 번째 부모에게 열을 계승시킨다 (직선 연결)
    if (c.parents.length > 0) {
      const fp = c.parents[0]!
      if (!laneIdx.has(fp)) {
        lanes[col] = fp
        laneIdx.set(fp, col)
      } else {
        // 첫 번째 부모가 이미 다른 열에 예약 → 현재 열 반납
        lanes[col] = ""
        insertVacant(vacant, col)
      }

      // 추가 부모(머지 부모): 각각 별도 열 할당
      for (let i = 1; i < c.parents.length; i++) {
        const ph = c.parents[i]!
        if (laneIdx.has(ph)) continue // 이미 예약됨
        let mc: number
        if (vacant.length > 0) {
          mc = vacant.shift()!
        } else {
          mc = lanes.length
          lanes.push("")
        }
        lanes[mc] = ph
        laneIdx.set(ph, mc)
      }
    } else {
      // 부모 없음 → 열 반납
      lanes[col] = ""
      insertVacant(vacant, col)
    }

    result.push({ hash: c.hash, col, row: rowIdx, parents: c.parents })
  }

  return result
}

/**
 * 테스트용 공개 API: 각 커밋의 레인 위치를 반환한다.
 */
export function assignColumns(sorted: readonly GraphCommit[]): readonly PositionedCommit[] {
  return assignColumnsInternal(sorted)
}

// --- 그래프 빌드 -------------------------------------------------------------

const COLOR_PALETTE = 8

function makeRow(width: number): Cell[] {
  const cells: Cell[] = []
  for (let i = 0; i < width; i++) {
    cells.push({ sym: " ", color: -1 })
  }
  return cells
}

// 후행 공백 셀 제거
function trimRow(cells: Cell[]): readonly Cell[] {
  let last = cells.length - 1
  while (last >= 0 && cells[last]!.sym === " ") last--
  return last < 0 ? [] : cells.slice(0, last + 1)
}

// 셀이 위·아래·왼쪽·오른쪽 중 어디로 이어지는지 — 같은 셀에 두 경로가 겹칠 때 OR 로 합친다
export const UP = 1
export const DOWN = 2
export const LEFT = 4
export const RIGHT = 8

export const SYM_MASK: Record<Sym, number> = {
  " ": 0,
  "●": 0,
  "◆": 0,
  "│": UP | DOWN,
  "─": LEFT | RIGHT,
  "╰": UP | RIGHT,
  "╯": UP | LEFT,
  "╮": LEFT | DOWN,
  "╭": RIGHT | DOWN,
  "├": UP | DOWN | RIGHT,
  "┤": UP | DOWN | LEFT,
  "┬": LEFT | RIGHT | DOWN,
  "┴": LEFT | RIGHT | UP,
  "┼": UP | DOWN | LEFT | RIGHT,
}

const MASK_SYM = new Map<number, Sym>()
for (const [sym, mask] of Object.entries(SYM_MASK) as [Sym, number][]) {
  if (mask !== 0) MASK_SYM.set(mask, sym)
}

/**
 * 경로 조각을 셀에 겹쳐 그린다.
 * gg 는 셀을 덮어써서 `│` 위에 `╰`·`╮` 가 오면 세로선이 끊긴다(머지 커밋의 first parent 가
 * 같은 열로 내려가는데 그 열에 `╰` 가 찍히는 경우 등). 연결 방향을 OR 해서 `├`·`┤`·`┬` 로 합치고,
 * 관통하는 세로선 색은 `vColor` 로 따로 남겨 두 lane 색이 모두 보이게 한다.
 */
export function overlay(cells: Cell[], col: number, sym: Sym, color: number): void {
  const prev = cells[col]!
  const prevMask = SYM_MASK[prev.sym]
  if (prevMask === 0) {
    cells[col] = { sym, color }
    return
  }
  const mask = prevMask | SYM_MASK[sym]
  const through = UP | DOWN
  const prevVertical = (prevMask & through) === through
  const nextVertical = sym === "│"
  // 세로선을 먼저 가진 쪽의 색을 vColor 로, 가로·곡선 조각의 색을 color 로 둔다
  const vColor = prevVertical ? (prev.vColor ?? prev.color) : nextVertical ? color : prev.vColor
  cells[col] = {
    sym: MASK_SYM.get(mask)!,
    color: nextVertical ? prev.color : color,
    ...(vColor !== undefined && (mask & through) === through ? { vColor } : {}),
  }
}

/**
 * gg drawRoute 포트: src 열에서 dst 열로 커넥터 경로를 그린다.
 * - 오른쪽(src < dst): ╰──╮
 * - 왼쪽(src > dst): ╯──╭
 * - 이미 그려진 조각과 겹치면 overlay 가 교차·분기 심볼로 합친다
 */
export function drawRoute(cells: Cell[], src: number, dst: number, color: number): void {
  if (src === dst) {
    overlay(cells, src, "│", color)
    return
  }
  const right = src < dst
  overlay(cells, src, right ? "╰" : "╯", color)
  for (let c = Math.min(src, dst) + 1; c < Math.max(src, dst); c++) overlay(cells, c, "─", color)
  overlay(cells, dst, right ? "╮" : "╭", color)
}

/**
 * gg BuildGraph 포트: 커밋 행과 커넥터 행을 계산해 Graph를 반환한다.
 *
 * 최적화: gg의 computeActiveLanes(O(n²))를 증분 Map 추적으로 O(n)으로 개선.
 * - activeLanes: 열 → {부모 hash, 종단 행} 을 행을 처리하면서 갱신
 * - 각 엔트리는 추가될 때 한 번, 만료될 때 한 번만 처리됨
 */
export function buildGraph(commits: readonly GraphCommit[]): Graph {
  if (commits.length === 0) return { rows: [], width: 0 }

  const sorted = temporalTopoSort(commits)
  const positioned = assignColumnsInternal(sorted)
  if (positioned.length === 0) return { rows: [], width: 0 }

  // 최대 열 폭
  let maxCol = 0
  for (const pc of positioned) {
    if (pc.col > maxCol) maxCol = pc.col
  }
  const width = maxCol + 1

  // hash → 위치 조회
  const posMap = new Map<string, { col: number; row: number }>()
  for (const pc of positioned) {
    posMap.set(pc.hash, { col: pc.col, row: pc.row })
  }

  // 색상 배정: 첫 번째 부모 체인이 같은 색을 공유 (gg 동일)
  const laneColor = new Map<string, number>()
  let nextColor = 0
  for (const pc of positioned) {
    if (!laneColor.has(pc.hash)) {
      laneColor.set(pc.hash, nextColor)
      nextColor = (nextColor + 1) % COLOR_PALETTE
    }
    if (pc.parents.length > 0 && !laneColor.has(pc.parents[0]!)) {
      laneColor.set(pc.parents[0]!, laneColor.get(pc.hash)!)
    }
  }

  // 활성 레인 증분 추적
  // endRow: 부모 커밋이 나타나는 행 번호 (화면 밖은 Infinity)
  // rowIdx=k에서 활성 = endRow > k인 항목
  const activeLanes = new Map<number, { hash: string; endRow: number }>()

  const rows: GraphRow[] = []

  for (let i = 0; i < positioned.length; i++) {
    const pc = positioned[i]!
    const nodeColor = laneColor.get(pc.hash) ?? 0

    // --- 커밋 행 ---
    const commitCells = makeRow(width)
    // 머지 커밋은 ◆, 일반 커밋은 ●
    commitCells[pc.col] = { sym: pc.parents.length > 1 ? "◆" : "●", color: nodeColor }

    // activeLanes(rowIdx=i): 행 0..i-1의 엣지 중 행 i를 가로지르는 것들
    // 현재 열은 이미 커밋 심볼이 있으므로 건너뜀
    for (const [col, lane] of activeLanes) {
      if (col !== pc.col && commitCells[col]!.sym === " ") {
        commitCells[col] = { sym: "│", color: laneColor.get(lane.hash) ?? 0 }
      }
    }

    // --- 커넥터 행 (마지막 커밋은 빈 배열) ---
    let connectorCells: Cell[] = []
    if (i < positioned.length - 1) {
      connectorCells = makeRow(width)

      // 첫 번째 부모로의 경로 — 화면 밖(아직 로드 안 된) 부모는 같은 열로 곧게 내려간다
      if (pc.parents.length > 0) {
        const fpPos = posMap.get(pc.parents[0]!)
        drawRoute(connectorCells, pc.col, fpPos?.col ?? pc.col, nodeColor)

        // 머지 부모들
        for (let j = 1; j < pc.parents.length; j++) {
          const ph = pc.parents[j]!
          const pPos = posMap.get(ph)
          if (pPos === undefined) continue
          drawRoute(connectorCells, pc.col, pPos.col, laneColor.get(ph) ?? 0)
        }
      }

      // 활성 레인 패스스루 — 이미 경로가 지나는 셀과는 overlay 로 합쳐 세로선이 끊기지 않게 한다
      for (const [col, lane] of activeLanes) {
        overlay(connectorCells, col, "│", laneColor.get(lane.hash) ?? 0)
      }
    }

    rows.push({
      hash: pc.hash,
      col: pc.col,
      color: nodeColor,
      commit: trimRow(commitCells),
      connector: trimRow(connectorCells),
    })

    // 활성 레인 갱신 (다음 행 rowIdx = i+1 준비)
    // commit[i]의 부모 엣지를 추가
    for (const ph of pc.parents) {
      const pPos = posMap.get(ph)
      if (pPos !== undefined) {
        // 화면 내 부모: 부모 열에 엔트리 추가
        activeLanes.set(pPos.col, { hash: ph, endRow: pPos.row })
      } else {
        // 화면 밖 부모: 현재 열에서 무한히 계속 (gg 동일)
        activeLanes.set(pc.col, { hash: pc.hash, endRow: Number.POSITIVE_INFINITY })
      }
    }

    // 종단 행 ≤ i+1인 엔트리는 rowIdx=i+1에서 비활성 → 제거
    for (const [col, lane] of activeLanes) {
      if (lane.endRow <= i + 1) {
        activeLanes.delete(col)
      }
    }
  }

  return { rows, width }
}

// --- ASCII 렌더링 (테스트 헬퍼) -----------------------------------------------

/**
 * 그래프를 ASCII 텍스트로 변환한다.
 * 각 커밋의 커밋 행과 커넥터 행을 순서대로 출력하며, 후행 공백은 제거한다.
 */
export function renderAscii(graph: Graph): string {
  const lines: string[] = []
  for (const row of graph.rows) {
    lines.push(row.commit.map((c) => c.sym).join(""))
    if (row.connector.length > 0) {
      lines.push(row.connector.map((c) => c.sym).join(""))
    }
  }
  return lines.join("\n")
}
