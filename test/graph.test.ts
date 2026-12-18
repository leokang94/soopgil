import { describe, expect, it } from "bun:test"
import {
  assignColumns,
  buildGraph,
  type Cell,
  drawRoute,
  type Graph,
  type GraphCommit,
  type GraphRow,
  overlay,
  renderAscii,
  temporalTopoSort,
} from "../src/shared/graph.ts"

// --- 테스트 헬퍼 -------------------------------------------------------------

function makeCommit(hash: string, parents: string[], daysAgo: number): GraphCommit {
  // date = Unix 초, daysAgo가 클수록 더 오래됨
  return { hash, parents, date: 1_700_000_000 - daysAgo * 86400 }
}

// --- 위상 정렬 테스트 (gg sort_test.go 포트) ----------------------------------

describe("temporalTopoSort", () => {
  it("선형 히스토리를 날짜 내림차순으로 반환한다", () => {
    // A → B → C (A 최신, C 가장 오래됨)
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const sorted = temporalTopoSort(commits)
    expect(sorted).toHaveLength(3)
    expect(sorted[0]!.hash).toBe("aaa0000")
    expect(sorted[1]!.hash).toBe("bbb0000")
    expect(sorted[2]!.hash).toBe("ccc0000")
  })

  it("브랜치+머지에서 위상 순서를 보장한다", () => {
    // M → A, B; A → C; B → C (M 최신, C 가장 오래됨)
    const commits = [
      makeCommit("mmm0000", ["aaa0000", "bbb0000"], 0),
      makeCommit("aaa0000", ["ccc0000"], 1),
      makeCommit("bbb0000", ["ccc0000"], 2),
      makeCommit("ccc0000", [], 3),
    ]
    const sorted = temporalTopoSort(commits)
    expect(sorted).toHaveLength(4)

    const pos = new Map(sorted.map((c, i) => [c.hash, i]))
    // 위상 순서 검증: 자식이 부모보다 먼저
    expect(pos.get("mmm0000")!).toBeLessThan(pos.get("aaa0000")!)
    expect(pos.get("mmm0000")!).toBeLessThan(pos.get("bbb0000")!)
    expect(pos.get("aaa0000")!).toBeLessThan(pos.get("ccc0000")!)
    expect(pos.get("bbb0000")!).toBeLessThan(pos.get("ccc0000")!)
  })

  it("빈 입력을 처리한다", () => {
    expect(temporalTopoSort([])).toHaveLength(0)
  })

  it("단일 커밋을 그대로 반환한다", () => {
    const commits = [makeCommit("aaa0000", [], 0)]
    const sorted = temporalTopoSort(commits)
    expect(sorted).toHaveLength(1)
    expect(sorted[0]!.hash).toBe("aaa0000")
  })

  it("집합 밖 부모를 가진 커밋을 처리한다 (페이지네이션 절단)", () => {
    const commits = [makeCommit("aaa0000", ["bbb0000"], 0)]
    const sorted = temporalTopoSort(commits)
    expect(sorted).toHaveLength(1)
  })

  it("날짜 동점인 커밋들도 위상 순서를 지킨다", () => {
    // 같은 날짜지만 A → B → C 순서여야 함
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 0),
      makeCommit("ccc0000", [], 0),
    ]
    const sorted = temporalTopoSort(commits)
    const pos = new Map(sorted.map((c, i) => [c.hash, i]))
    expect(pos.get("aaa0000")!).toBeLessThan(pos.get("bbb0000")!)
    expect(pos.get("bbb0000")!).toBeLessThan(pos.get("ccc0000")!)
  })
})

// --- 열 배정 테스트 (gg column_test.go 포트) ---------------------------------

describe("assignColumns", () => {
  it("선형 히스토리는 모두 열 0", () => {
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const positioned = assignColumns(commits)
    expect(positioned).toHaveLength(3)
    for (let i = 0; i < positioned.length; i++) {
      expect(positioned[i]!.col).toBe(0)
    }
  })

  it("두 브랜치는 서로 다른 열에 배치된다", () => {
    // A → C (열 0), B → C (열 1)
    const commits = [
      makeCommit("aaa0000", ["ccc0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const positioned = assignColumns(commits)
    expect(positioned).toHaveLength(3)
    expect(positioned[0]!.col).not.toBe(positioned[1]!.col)
  })

  it("머지 커밋과 첫 번째 부모는 같은 열을 공유한다", () => {
    // M → A (첫 번째 부모), B; A → C; B → C
    const commits = [
      makeCommit("mmm0000", ["aaa0000", "bbb0000"], 0),
      makeCommit("aaa0000", ["ccc0000"], 1),
      makeCommit("bbb0000", ["ccc0000"], 2),
      makeCommit("ccc0000", [], 3),
    ]
    const positioned = assignColumns(commits)
    expect(positioned).toHaveLength(4)
    const colM = positioned[0]!.col
    const colA = positioned[1]!.col
    const colB = positioned[2]!.col
    expect(colM).toBe(colA) // 첫 번째 부모 계승
    expect(colB).not.toBe(colM) // 머지 부모는 별도 열
  })

  it("긴 선형 체인에서 첫 번째 부모는 계속 같은 열에 있다", () => {
    const commits: GraphCommit[] = []
    for (let i = 0; i < 10; i++) {
      const hash = `aaaa${i}00`
      const parents = i < 9 ? [`aaaa${i + 1}00`] : []
      commits.push(makeCommit(hash, parents, i))
    }
    const positioned = assignColumns(commits)
    for (const pc of positioned) {
      expect(pc.col).toBe(0)
    }
  })

  it("빈 입력을 처리한다", () => {
    expect(assignColumns([])).toHaveLength(0)
  })

  it("빈 레인을 재사용한다", () => {
    // A → C (열 0, C 없음), B (새 커밋)
    // A가 처리된 후 열 0이 반납되면 B가 재사용해야 함
    const commits = [
      makeCommit("aaa0000", [], 0), // 부모 없음 → 열 반납
      makeCommit("bbb0000", [], 1),
    ]
    const positioned = assignColumns(commits)
    expect(positioned[0]!.col).toBe(0)
    expect(positioned[1]!.col).toBe(0) // 재사용
  })
})

// --- 그래프 빌드 테스트 (gg connector_test.go 포트) --------------------------

describe("buildGraph", () => {
  it("선형 히스토리에서 커밋 행 수가 맞다", () => {
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    expect(graph.rows).toHaveLength(3)

    // 모든 행에 커밋 심볼이 있어야 한다
    for (const row of graph.rows) {
      const hasSymbol = row.commit.some((c) => c.sym === "●" || c.sym === "◆")
      expect(hasSymbol).toBe(true)
    }
  })

  it("커밋당 정확히 하나의 GraphRow가 생성된다 (detail row 없음)", () => {
    const commits = [makeCommit("aaa0000", ["bbb0000"], 0), makeCommit("bbb0000", [], 1)]
    const graph = buildGraph(commits)
    // gg와 달리 detail row가 없으므로 커밋 수 = 행 수
    expect(graph.rows).toHaveLength(2)
    expect(graph.rows.every((r) => r.hash !== "")).toBe(true)
  })

  it("머지 커밋에 ◆ 심볼이 사용된다", () => {
    const commits = [
      makeCommit("mmm0000", ["aaa0000", "bbb0000"], 0),
      makeCommit("aaa0000", [], 1),
      makeCommit("bbb0000", [], 2),
    ]
    const graph = buildGraph(commits)
    const mergeRow = graph.rows.find((r) => r.hash === "mmm0000")!
    expect(mergeRow.commit.some((c) => c.sym === "◆")).toBe(true)
  })

  it("마지막 커밋을 제외한 모든 커밋에 커넥터가 있다", () => {
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    // 마지막 행 전까지는 모두 커넥터가 있어야 한다
    for (let i = 0; i < graph.rows.length - 1; i++) {
      expect(graph.rows[i]!.connector.length).toBeGreaterThan(0)
    }
    // 마지막 행은 빈 커넥터
    expect(graph.rows[graph.rows.length - 1]!.connector).toHaveLength(0)
  })

  it("두 브랜치 수렴 시 패스스루 │가 나타난다", () => {
    // A(열 0) → C, B(열 1) → C, C(열 0)
    const commits = [
      makeCommit("aaa0000", ["ccc0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    const bRow = graph.rows.find((r) => r.hash === "bbb0000")!
    // B의 커밋 행 열 0에는 A→C 패스스루 │가 있어야 한다
    expect(bRow.commit[0]!.sym).toBe("│")
  })

  it("빈 그래프를 반환한다", () => {
    const graph = buildGraph([])
    expect(graph.rows).toHaveLength(0)
    expect(graph.width).toBe(0)
  })

  it("단일 커밋을 처리한다", () => {
    const graph = buildGraph([makeCommit("aaa0000", [], 0)])
    expect(graph.rows).toHaveLength(1)
    expect(graph.rows[0]!.commit[0]!.sym).toBe("●")
    expect(graph.rows[0]!.connector).toHaveLength(0)
  })

  it("서로 다른 브랜치는 다른 색상을 갖는다", () => {
    const commits = [
      makeCommit("aaa0000", ["ccc0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    const colorOf = (hash: string) => graph.rows.find((r) => r.hash === hash)!.color
    expect(colorOf("aaa0000")).not.toBe(colorOf("bbb0000"))
  })

  it("100개 선형 체인에서 패닉 없이 처리한다", () => {
    const commits: GraphCommit[] = []
    for (let i = 0; i < 100; i++) {
      commits.push(makeCommit(padHash(i), i < 99 ? [padHash(i + 1)] : [], i))
    }
    const graph = buildGraph(commits)
    expect(graph.rows).toHaveLength(100)
  })

  it("화면 밖 부모가 있는 경우 커넥터에 │가 나타난다", () => {
    const commits = [
      makeCommit("aaa0000", ["xxx0000"], 0), // xxx는 화면 밖
      makeCommit("bbb0000", ["yyy0000"], 1), // yyy도 화면 밖
    ]
    const graph = buildGraph(commits)
    // 두 커밋 사이의 커넥터 행에 │가 있어야 한다
    const connRow = graph.rows[0]!.connector
    expect(connRow.some((c) => c.sym === "│")).toBe(true)
    // detail 행도 │가 있어야 한다 (커밋 행의 커넥터)
    expect(graph.rows[1]!.commit.some((c) => c.sym !== " ")).toBe(true)
  })

  it("화면 밖 부모가 있는 레인이 다음 커밋 행에 패스스루된다", () => {
    // A(부모 화면 밖, 열 0), B → C (열 1), C(열 0)
    const commits = [
      makeCommit("aaa0000", ["xxx0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    const bRow = graph.rows.find((r) => r.hash === "bbb0000")!
    // B의 커밋 행에서 열 0은 A의 화면 밖 레인 패스스루 │여야 한다
    expect(bRow.commit[0]!.sym).not.toBe(" ")
  })

  it("renderAscii가 선형 히스토리를 올바르게 출력한다", () => {
    const commits = [
      makeCommit("aaa0000", ["bbb0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const ascii = renderAscii(buildGraph(commits))
    // 커밋 심볼 3개와 커넥터 2개
    const lines = ascii.split("\n")
    expect(lines.filter((l) => l.includes("●"))).toHaveLength(3)
    expect(lines.filter((l) => l === "│")).toHaveLength(2)
  })

  it("renderAscii가 두 브랜치 수렴을 올바르게 출력한다", () => {
    // A(열 0) → C, B(열 1) → C, C(열 0)
    const commits = [
      makeCommit("aaa0000", ["ccc0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    // gg 는 열 0 의 │ 위에 ╭ 를 덮어써 A 에서 내려오는 선이 끊겼다 — 합류 지점은 ├ 여야 한다
    expect(renderAscii(buildGraph(commits))).toBe("●\n│\n│●\n├╯\n●")
  })

  it("머지 커밋의 first parent 가 같은 열로 내려가면 머지 경로와 겹쳐도 세로선이 이어진다", () => {
    // M(0) = merge(P, F); F(1) → P; P(0)
    const commits = [
      makeCommit("mmm0000", ["ppp0000", "fff0000"], 0),
      makeCommit("fff0000", ["ppp0000"], 1),
      makeCommit("ppp0000", [], 2),
    ]
    expect(renderAscii(buildGraph(commits))).toBe("◆\n├╮\n│●\n├╯\n●")
  })

  it("overlay 는 관통하는 세로선 색을 vColor 로 남긴다", () => {
    const cells: Cell[] = [
      { sym: " ", color: -1 },
      { sym: " ", color: -1 },
      { sym: " ", color: -1 },
    ]
    overlay(cells, 1, "│", 3)
    drawRoute(cells, 0, 2, 5)
    expect(cells).toEqual([
      { sym: "╰", color: 5 },
      { sym: "┼", color: 5, vColor: 3 },
      { sym: "╮", color: 5 },
    ])
  })

  it("GraphRow.col과 GraphRow.color가 커밋 심볼 위치와 일치한다", () => {
    const commits = [
      makeCommit("aaa0000", ["ccc0000"], 0),
      makeCommit("bbb0000", ["ccc0000"], 1),
      makeCommit("ccc0000", [], 2),
    ]
    const graph = buildGraph(commits)
    for (const row of graph.rows) {
      // col 위치의 셀이 커밋 심볼이어야 한다
      const sym = row.commit[row.col]?.sym
      expect(sym === "●" || sym === "◆").toBe(true)
      // color가 col 위치의 셀 색상과 일치해야 한다
      expect(row.commit[row.col]?.color).toBe(row.color)
    }
  })
})

// --- 파리티 테스트: O(n) 증분 vs O(n²) 참조 구현 ----------------------------

describe("buildGraph 파리티 테스트", () => {
  // gg의 computeActiveLanes를 직접 번역한 O(n²) 참조 구현
  // 최적화된 buildGraph와 동일한 출력을 내야 한다
  function buildGraphRef(commits: readonly GraphCommit[]): Graph {
    if (commits.length === 0) return { rows: [], width: 0 }

    const sorted = temporalTopoSort(commits)
    const positioned = assignColumns(sorted)
    if (positioned.length === 0) return { rows: [], width: 0 }

    const parentsOf = new Map<string, readonly string[]>()
    for (const c of sorted) parentsOf.set(c.hash, c.parents)

    const posMap = new Map<string, { col: number; row: number }>()
    for (const pc of positioned) posMap.set(pc.hash, { col: pc.col, row: pc.row })

    let maxCol = 0
    for (const pc of positioned) if (pc.col > maxCol) maxCol = pc.col
    const width = maxCol + 1

    const laneColor = new Map<string, number>()
    let nextColor = 0
    for (const pc of positioned) {
      if (!laneColor.has(pc.hash)) {
        laneColor.set(pc.hash, nextColor)
        nextColor = (nextColor + 1) % 8
      }
      const fp = (parentsOf.get(pc.hash) ?? [])[0]
      if (fp !== undefined && !laneColor.has(fp)) {
        laneColor.set(fp, laneColor.get(pc.hash)!)
      }
    }

    // gg computeActiveLanes 직역 (O(n) per call)
    function computeActiveLanesRef(rowIdx: number): Map<number, string> {
      const active = new Map<number, string>()
      for (let i = 0; i < rowIdx; i++) {
        const pc = positioned[i]!
        for (const ph of parentsOf.get(pc.hash) ?? []) {
          const pPos = posMap.get(ph)
          if (pPos === undefined) {
            // 화면 밖 부모: 자식 열에서 계속
            active.set(pc.col, pc.hash)
          } else if (pPos.row > rowIdx) {
            active.set(pPos.col, ph)
          }
        }
      }
      return active
    }

    function makeRowRef(w: number): Cell[] {
      const cells: Cell[] = []
      for (let i = 0; i < w; i++) cells.push({ sym: " ", color: -1 })
      return cells
    }

    function trimRowRef(cells: Cell[]): readonly Cell[] {
      let last = cells.length - 1
      while (last >= 0 && cells[last]!.sym === " ") last--
      return last < 0 ? [] : cells.slice(0, last + 1)
    }

    const rows: GraphRow[] = []
    for (let i = 0; i < positioned.length; i++) {
      const pc = positioned[i]!
      const parents = parentsOf.get(pc.hash) ?? []
      const nodeColor = laneColor.get(pc.hash) ?? 0

      const commitCells = makeRowRef(width)
      commitCells[pc.col] = { sym: parents.length > 1 ? "◆" : "●", color: nodeColor }

      for (const [col, hash] of computeActiveLanesRef(i)) {
        if (col !== pc.col && commitCells[col]!.sym === " ") {
          commitCells[col] = { sym: "│", color: laneColor.get(hash) ?? 0 }
        }
      }

      let connectorCells: Cell[] = []
      if (i < positioned.length - 1) {
        connectorCells = makeRowRef(width)
        if (parents.length > 0) {
          drawRoute(connectorCells, pc.col, posMap.get(parents[0]!)?.col ?? pc.col, nodeColor)
          for (let j = 1; j < parents.length; j++) {
            const ph = parents[j]!
            const pPos = posMap.get(ph)
            if (pPos === undefined) continue
            drawRoute(connectorCells, pc.col, pPos.col, laneColor.get(ph) ?? 0)
          }
        }
        for (const [col, hash] of computeActiveLanesRef(i)) {
          overlay(connectorCells, col, "│", laneColor.get(hash) ?? 0)
        }
      }

      rows.push({
        hash: pc.hash,
        col: pc.col,
        color: nodeColor,
        commit: trimRowRef(commitCells),
        connector: trimRowRef(connectorCells),
      })
    }
    return { rows, width }
  }

  // 결정론적 LCG 의사난수 생성기
  function makeLcg(seed: number): () => number {
    let s = seed >>> 0
    return () => {
      s = ((Math.imul(s, 1664525) + 1013904223) | 0) >>> 0
      return s / 0x100000000
    }
  }

  // 머지와 브랜치가 섞인 무작위 DAG 생성
  function makeRandomDag(n: number, seed: number): GraphCommit[] {
    const rng = makeLcg(seed)
    const commits: GraphCommit[] = []
    for (let i = 0; i < n; i++) {
      const hash = `c${String(i).padStart(5, "0")}`
      const date = n - i // 인덱스가 작을수록 최신
      const parents: string[] = []

      if (i < n - 1) {
        // 첫 번째 부모: i+1 ~ i+3 중 하나 (대부분 직선)
        const remaining = n - i - 1
        const fpOff = Math.floor(rng() * Math.min(3, remaining)) + 1
        parents.push(`c${String(i + fpOff).padStart(5, "0")}`)

        // 20% 확률로 머지 (두 번째 부모)
        if (rng() < 0.2 && remaining >= 2) {
          const mpOff = Math.floor(rng() * Math.min(8, remaining)) + 1
          const mph = `c${String(i + mpOff).padStart(5, "0")}`
          if (mph !== parents[0]) parents.push(mph)
        }
      }
      commits.push({ hash, parents, date })
    }
    return commits
  }

  it("300개 무작위 DAG에서 O(n) 구현과 O(n²) 참조 구현의 출력이 동일하다", () => {
    const dag = makeRandomDag(300, 42)
    const fast = renderAscii(buildGraph(dag))
    const ref = renderAscii(buildGraphRef(dag))
    expect(fast).toBe(ref)
  })

  it("다른 시드의 무작위 DAG에서도 두 구현이 동일하다", () => {
    const dag = makeRandomDag(200, 1337)
    expect(renderAscii(buildGraph(dag))).toBe(renderAscii(buildGraphRef(dag)))
  })
})

// --- 크기 테스트: 5000개 커밋 ------------------------------------------------

describe("buildGraph 크기 테스트", () => {
  it("5000개 선형+머지 커밋도 오류 없이 처리한다", () => {
    const commits: GraphCommit[] = []
    // 주로 선형, 가끔 머지
    for (let i = 0; i < 5000; i++) {
      const parents: string[] = []
      if (i < 4999) parents.push(padHash(i + 1))
      if (i % 50 === 0 && i + 10 < 5000) parents.push(padHash(i + 10))
      commits.push(makeCommit(padHash(i), parents, i))
    }
    const graph = buildGraph(commits)
    expect(graph.rows).toHaveLength(5000)
    expect(graph.width).toBeGreaterThan(0)
  })
})

// --- 헬퍼 -------------------------------------------------------------------

function padHash(n: number): string {
  return `h${String(n).padStart(7, "0")}`
}
