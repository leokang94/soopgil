// 메인 앱 컴포넌트 — 그래프 뷰, 검색, 브랜치 picker, 키보드 내비게이션, Changes pane
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { type ChangesTarget, parseRange } from "../shared/changes.ts"
import type { GraphCommit } from "../shared/graph.ts"
import { buildGraph } from "../shared/graph.ts"
import type { PickerState } from "../shared/picker.ts"
import { buildPickerItems, createPickerState, focusToggle, openPicker } from "../shared/picker.ts"
import type { ReviewComment } from "../shared/review.ts"
import { type CommitRow, type RepoSnapshot, UNCOMMITTED } from "../shared/schemas.ts"
import type { SearchScope } from "../shared/search.ts"
import { copyValue, matchesCommit, nextScope, scopeLabel, stepMatch } from "../shared/search.ts"
import { viewLabel } from "../shared/selection.ts"
import { fetchSnapshot, putSelection, runFetch } from "./api.ts"
import { ChangesView } from "./changes/ChangesView.tsx"
import { GraphList } from "./GraphList.tsx"
import { Picker } from "./Picker.tsx"

// ── URL 파싱 ─────────────────────────────────────────────────────────────────

function getRoot(): string {
  return new URLSearchParams(window.location.search).get("root") ?? ""
}

// CLI 의 `show <rev>`·`diff <a>..<b>`·`status` 가 URL 로 넘긴 고정 대상 — 없으면 graph 에서 고른다
function viewTarget(): ChangesTarget | null {
  const p = new URLSearchParams(window.location.search)
  const view = p.get("view")
  const rev = p.get("rev")
  if (view === "show" && rev) return { kind: "commit", rev }
  if (view === "diff") return parseRange(p.get("range") ?? "")
  if (view === "status") return { kind: "working" }
  return null
}

// ── App ───────────────────────────────────────────────────────────────────────

export function App() {
  const root = getRoot()
  const fixedTarget = viewTarget()
  // CLI 대상으로 열리면 Changes 가 전체 폭을 쓰고 graph 는 버튼으로 연다
  const [showGraph, setShowGraph] = createSignal(fixedTarget === null)
  const [paneOpen, setPaneOpen] = createSignal(fixedTarget !== null)
  // SSE 이벤트마다 올라가는 값 — Changes pane 이 working 대상을 다시 읽는 신호
  const [refreshTick, setRefreshTick] = createSignal(0)
  const [reviewQueue, setReviewQueue] = createSignal<readonly ReviewComment[]>([])

  const [snapshot, setSnapshot] = createSignal<RepoSnapshot | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [loadingMore, setLoadingMore] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [cursorIdx, setCursorIdx] = createSignal(-1)
  const [toast, setToast] = createSignal<string | null>(null)
  let toastTimer: number | undefined

  // 검색 상태
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchInput, setSearchInput] = createSignal("")
  const [searchQuery, setSearchQuery] = createSignal("")
  const [searchScope, setSearchScope] = createSignal<SearchScope>("unified")
  const [searchMatchIdx, setSearchMatchIdx] = createSignal(0)
  let searchInputRef!: HTMLInputElement

  // 브랜치 picker 상태
  const [pickerState, setPickerState] = createSignal<PickerState>(createPickerState())

  // ── 파생 상태 ──────────────────────────────────────────────────────────────

  const graph = createMemo(() => {
    const snap = snapshot()
    if (!snap || snap.commits.length === 0) return null
    const gc: GraphCommit[] = snap.commits.map((c) => ({
      hash: c.hash,
      parents: c.parents,
      date: c.commitDate,
    }))
    return buildGraph(gc)
  })

  const commitMap = createMemo((): ReadonlyMap<string, CommitRow> => {
    const snap = snapshot()
    if (!snap) return new Map()
    return new Map(snap.commits.map((c) => [c.hash, c]))
  })

  const selectedHash = createMemo(() => {
    const g = graph()
    const idx = cursorIdx()
    if (!g || idx < 0 || idx >= g.rows.length) return null
    return g.rows[idx]?.hash ?? null
  })

  // pane 이 보여 줄 대상 — CLI 고정 대상이 우선, 아니면 graph 에서 고른 행(작업 트리 행은 working)
  const changesTarget = createMemo((): ChangesTarget | null => {
    if (fixedTarget) return fixedTarget
    const hash = selectedHash()
    if (!hash) return null
    return hash === UNCOMMITTED ? { kind: "working" } : { kind: "commit", rev: hash }
  })

  // 검색 매치: 그래프 행 인덱스 목록
  const searchMatches = createMemo(() => {
    const g = graph()
    const cm = commitMap()
    const q = searchQuery()
    const sc = searchScope()
    if (!g || !q) return []
    const matches: number[] = []
    for (let i = 0; i < g.rows.length; i++) {
      const row = g.rows[i]
      if (!row) continue
      const commit = cm.get(row.hash)
      if (commit && matchesCommit(commit, q, sc)) matches.push(i)
    }
    return matches
  })

  const searchMatchSet = createMemo(() => {
    const g = graph()
    const matches = searchMatches()
    if (!g || matches.length === 0) return new Set<string>()
    return new Set(matches.map((i) => g.rows[i]?.hash ?? "").filter(Boolean))
  })

  const currentMatchHash = createMemo(() => {
    const g = graph()
    const matches = searchMatches()
    const idx = searchMatchIdx()
    if (!g || matches.length === 0) return null
    return g.rows[matches[idx] ?? 0]?.hash ?? null
  })

  // ── 데이터 로드 ────────────────────────────────────────────────────────────

  async function loadSnapshot(opts?: { limit?: number }) {
    if (!root) return
    setError(null)
    const result = await runFetch(fetchSnapshot(root, 0, opts?.limit))
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSnapshot(result.data)
    if (cursorIdx() < 0 && result.data.commits.length > 0) setCursorIdx(0)
  }

  async function loadMore() {
    if (loadingMore() || !snapshot()?.hasMore) return
    setLoadingMore(true)
    const snap = snapshot()
    if (!snap) {
      setLoadingMore(false)
      return
    }
    // skip 은 git log 기준 commit 수 — 맨 위 작업 트리 행은 log 에 없으므로 빼고 센다
    const loaded = snap.commits.filter((c) => c.hash !== UNCOMMITTED).length
    const result = await runFetch(fetchSnapshot(root, loaded))
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    // 기존 commits에 새 페이지 추가 (uncommitted 중복 제거)
    const existingHashes = new Set(snap.commits.map((c) => c.hash))
    const newCommits = result.data.commits.filter((c) => !existingHashes.has(c.hash))
    setSnapshot({
      ...snap,
      commits: [...snap.commits, ...newCommits],
      hasMore: result.data.hasMore,
    })
  }

  // ── 초기 로드 + SSE live refresh ──────────────────────────────────────────

  createEffect(
    () => null,
    () => {
      if (!root) return
      setLoading(true)
      void loadSnapshot().finally(() => setLoading(false))

      let debounce: number | undefined
      const refresh = () => {
        clearTimeout(debounce)
        debounce = window.setTimeout(async () => {
          const count = snapshot()?.commits.filter((c) => c.hash !== UNCOMMITTED).length ?? 0
          await loadSnapshot({ limit: count || undefined })
          setRefreshTick((n) => n + 1)
        }, 200)
      }

      // 브라우저는 host 당 HTTP/1.1 연결을 6개까지만 열고 SSE 는 그중 하나를 계속 잡는다.
      // 숨은 탭이나 떠난 페이지(bfcache)까지 붙들고 있으면 soopgil 탭 몇 개만으로 다른 API 요청이
      // 연결 대기열에서 멈춘다. 그래서 보이는 페이지만 구독하고, 다시 보이면 그 사이 변경을 한 번 읽는다.
      let es: EventSource | null = null
      const connect = () => {
        if (es) return
        es = new EventSource(`/api/watch?root=${encodeURIComponent(root)}`)
        es.onmessage = (ev) => {
          try {
            const data = JSON.parse(ev.data as string) as { type: string }
            if (data.type === "refs" || data.type === "workdir") refresh()
          } catch {}
        }
      }
      const disconnect = () => {
        es?.close()
        es = null
      }
      const onVisibility = () => {
        if (document.visibilityState !== "visible") return disconnect()
        connect()
        refresh()
      }
      const onPageShow = (e: PageTransitionEvent) => {
        if (e.persisted) onVisibility()
      }

      if (document.visibilityState === "visible") connect()
      document.addEventListener("visibilitychange", onVisibility)
      window.addEventListener("pagehide", disconnect)
      window.addEventListener("pageshow", onPageShow)

      onCleanup(() => {
        disconnect()
        clearTimeout(debounce)
        document.removeEventListener("visibilitychange", onVisibility)
        window.removeEventListener("pagehide", disconnect)
        window.removeEventListener("pageshow", onPageShow)
      })
    },
  )

  // ── 토스트 ─────────────────────────────────────────────────────────────────

  function showToast(msg: string) {
    setToast(msg)
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => setToast(null), 2000)
  }

  // ── 검색 ───────────────────────────────────────────────────────────────────

  createEffect(
    () => searchOpen(),
    (open) => {
      if (open && searchInputRef) searchInputRef.focus()
    },
  )

  function commitSearch() {
    const q = searchInputRef?.value ?? searchInput()
    setSearchQuery(q)
    setSearchOpen(false)
    if (!q) return
    const g = graph()
    const cm = commitMap()
    if (!g) return
    const sc = searchScope()
    const matches: number[] = []
    for (let i = 0; i < g.rows.length; i++) {
      const row = g.rows[i]
      if (!row) continue
      const commit = cm.get(row.hash)
      if (commit && matchesCommit(commit, q, sc)) matches.push(i)
    }
    if (matches.length === 0) return
    const cursor = cursorIdx()
    const startIdx = matches.findIndex((i) => i >= cursor)
    const idx = Math.max(startIdx, 0)
    setSearchMatchIdx(idx)
    setCursorIdx(matches[idx] ?? cursor)
  }

  function clearSearch() {
    setSearchQuery("")
    setSearchOpen(false)
    setSearchInput("")
    setSearchMatchIdx(0)
  }

  function navigateSearch(step: 1 | -1) {
    const matches = searchMatches()
    if (matches.length === 0) return
    const newIdx = stepMatch(matches.length, searchMatchIdx(), step)
    setSearchMatchIdx(newIdx)
    const rowIdx = matches[newIdx]
    if (rowIdx != null) setCursorIdx(rowIdx)
  }

  // ── 브랜치 picker / selection ───────────────────────────────────────────────

  function openPickerOverlay() {
    const snap = snapshot()
    if (!snap) return
    const items = buildPickerItems(snap.localBranches, snap.remoteBranches)
    const sel = snap.selection.branches ?? []
    setPickerState(openPicker(createPickerState(snap.mainBranch, snap.branch ?? ""), items, sel))
  }

  async function applyPickerSelection(pickOrder: readonly string[]) {
    const snap = snapshot()
    if (!snap) return
    setPickerState({ ...pickerState(), visible: false })
    const newSel = pickOrder.length === 0 ? ["@main", "@current"] : [...pickOrder]
    const previous = snap.selection.previous
    const result = await runFetch(putSelection(root, newSel, previous?.length ? previous : null))
    if (!result.ok) {
      setError(result.error)
      return
    }
    setLoading(true)
    await loadSnapshot()
    setLoading(false)
  }

  async function applyFocusToggle() {
    const snap = snapshot()
    if (!snap) return
    const next = focusToggle(snap.selection.branches ?? [], snap.selection.previous ?? [])
    if (!next) {
      showToast("이전 선택 없음")
      return
    }
    const result = await runFetch(putSelection(root, next.branches, next.previous))
    if (!result.ok) {
      setError(result.error)
      return
    }
    setLoading(true)
    await loadSnapshot()
    setLoading(false)
  }

  // ── Ctrl+Y 복사 (검색 중) ───────────────────────────────────────────────────

  function copySearchMatch() {
    const hash = currentMatchHash()
    const commit = hash ? commitMap().get(hash) : undefined
    if (!commit) return
    const val = copyValue(commit, searchQuery(), searchScope())
    if (val) void navigator.clipboard.writeText(val).then(() => showToast(`복사됨: ${val}`))
  }

  // ── 전역 키보드 핸들러 ──────────────────────────────────────────────────────

  createEffect(
    () => null,
    () => {
      function onKeyDown(e: KeyboardEvent) {
        if (e.isComposing) return

        const target = e.target as HTMLElement
        const isNonSearchInput =
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable) &&
          target !== searchInputRef

        if (isNonSearchInput) return

        // picker가 열려 있을 때 Esc
        if (pickerState().visible) {
          if (e.key === "Escape") {
            e.preventDefault()
            setPickerState({ ...pickerState(), visible: false })
          }
          return
        }

        // 검색 input이 포커스된 경우
        if (target === searchInputRef) {
          switch (e.key) {
            case "Tab":
              e.preventDefault()
              setSearchScope(nextScope(searchScope()))
              break
            case "Enter":
              e.preventDefault()
              commitSearch()
              break
            case "Escape":
              e.preventDefault()
              clearSearch()
              break
            default:
              if (e.ctrlKey && e.key === "y") {
                e.preventDefault()
                copySearchMatch()
              }
          }
          return
        }

        // 그래프 내비게이션
        const g = graph()
        switch (e.key) {
          case "/":
            e.preventDefault()
            setSearchOpen(true)
            setSearchInput("")
            break
          case "n":
            if (searchQuery()) {
              e.preventDefault()
              navigateSearch(1)
            }
            break
          case "N":
            if (searchQuery()) {
              e.preventDefault()
              navigateSearch(-1)
            }
            break
          case "y":
            // gg 와 같이 검색을 확정한 뒤에도 Ctrl+Y 로 현재 매치의 scope 별 값을 복사한다
            if (e.ctrlKey && searchQuery()) {
              e.preventDefault()
              copySearchMatch()
            }
            break
          case "Escape":
            if (searchQuery()) {
              e.preventDefault()
              clearSearch()
            } else if (paneOpen() && !fixedTarget) {
              e.preventDefault()
              setPaneOpen(false)
            }
            break
          case "b":
            e.preventDefault()
            openPickerOverlay()
            break
          case "f":
            e.preventDefault()
            void applyFocusToggle()
            break
          case "j":
          case "ArrowDown":
            e.preventDefault()
            if (g) setCursorIdx(Math.min(cursorIdx() + 1, g.rows.length - 1))
            break
          case "k":
          case "ArrowUp":
            e.preventDefault()
            if (g) setCursorIdx(Math.max(cursorIdx() - 1, 0))
            break
          case "g":
            e.preventDefault()
            setCursorIdx(0)
            break
          case "G":
            e.preventDefault()
            if (g) setCursorIdx(g.rows.length - 1)
            break
          case "Enter":
            if (cursorIdx() >= 0) {
              e.preventDefault()
              setPaneOpen(true)
            }
            break
        }
      }

      window.addEventListener("keydown", onKeyDown)
      onCleanup(() => window.removeEventListener("keydown", onKeyDown))
    },
  )

  // ── 렌더링 ─────────────────────────────────────────────────────────────────

  const selLabel = () => viewLabel(snapshot()?.selection.branches)
  const repoName = () => snapshot()?.root.split("/").at(-1) ?? root.split("/").at(-1) ?? "soopgil"
  const branchName = () => snapshot()?.branch ?? "(detached)"

  return (
    <div
      style={{
        height: "100vh",
        display: "flex",
        "flex-direction": "column",
        background: "#0d1117",
        color: "#c9d1d9",
        "font-family": "system-ui, -apple-system, sans-serif",
        overflow: "hidden",
      }}
    >
      {/* 헤더 */}
      <header
        style={{
          display: "flex",
          "align-items": "center",
          gap: "12px",
          padding: "0 12px",
          height: "36px",
          background: "#161b22",
          "border-bottom": "1px solid #21262d",
          "flex-shrink": "0",
        }}
      >
        <span style={{ color: "#c9d1d9", "font-weight": "600", "font-size": "14px" }}>
          {repoName()}
        </span>
        <span style={{ color: "#388bfd", "font-size": "13px", "font-family": "monospace" }}>
          {branchName()}
        </span>
        <span style={{ color: "#6e7681", "font-size": "12px" }}>{selLabel()}</span>
        <div style={{ flex: "1" }} />
        <Show when={loading()}>
          <span style={{ color: "#6e7681", "font-size": "12px" }}>Loading…</span>
        </Show>
        <Show when={fixedTarget}>
          <button
            type="button"
            style={{
              padding: "2px 10px",
              background: "transparent",
              border: "1px solid #30363d",
              "border-radius": "4px",
              color: "#8b949e",
              "font-size": "12px",
              cursor: "pointer",
            }}
            onClick={() => setShowGraph(!showGraph())}
          >
            {showGraph() ? "Hide graph" : "Graph"}
          </button>
        </Show>
        <button
          type="button"
          style={{
            padding: "2px 10px",
            background: "transparent",
            border: "1px solid #30363d",
            "border-radius": "4px",
            color: "#8b949e",
            "font-size": "12px",
            cursor: "pointer",
          }}
          onClick={openPickerOverlay}
        >
          Branches
        </button>
      </header>

      {/* 에러 배너 */}
      <Show when={error()}>
        {(e) => (
          <div
            style={{
              background: "#2d1414",
              color: "#f85149",
              padding: "6px 12px",
              "font-size": "13px",
              "flex-shrink": "0",
              display: "flex",
              "align-items": "center",
              gap: "8px",
            }}
          >
            <span>⚠ {e()}</span>
            <button
              type="button"
              style={{ background: "none", border: "none", color: "#f85149", cursor: "pointer" }}
              onClick={() => setError(null)}
            >
              ✕
            </button>
          </div>
        )}
      </Show>

      {/* 검색 바 */}
      <Show when={searchOpen() || searchQuery()}>
        <div
          style={{
            display: "flex",
            "align-items": "center",
            gap: "8px",
            padding: "4px 12px",
            background: "#161b22",
            "border-bottom": "1px solid #21262d",
            "flex-shrink": "0",
            "font-size": "13px",
          }}
        >
          <span style={{ color: "#6e7681" }}>/</span>
          <Show when={searchOpen()}>
            <input
              ref={searchInputRef}
              type="text"
              value={searchInput()}
              onInput={(e) => setSearchInput(e.currentTarget.value)}
              placeholder="검색..."
              style={{
                background: "transparent",
                border: "none",
                outline: "none",
                color: "#c9d1d9",
                "font-size": "13px",
                "font-family": "monospace",
                width: "200px",
              }}
            />
          </Show>
          <Show when={!searchOpen() && searchQuery()}>
            <span style={{ color: "#c9d1d9", "font-family": "monospace" }}>{searchQuery()}</span>
          </Show>
          <span
            style={{
              padding: "0 6px",
              background: "#21262d",
              "border-radius": "3px",
              color: "#8b949e",
              "font-size": "11px",
            }}
          >
            {scopeLabel(searchScope())}
          </span>
          <Show when={searchQuery() && searchMatches().length > 0}>
            <span style={{ color: "#6e7681", "font-size": "12px" }}>
              {searchMatchIdx() + 1}/{searchMatches().length}
            </span>
          </Show>
          <Show when={searchQuery() && searchMatches().length === 0}>
            <span style={{ color: "#f85149", "font-size": "12px" }}>매치 없음</span>
          </Show>
        </div>
      </Show>

      {/* 본문: 그래프 | Changes */}
      <div style={{ display: "flex", flex: "1", overflow: "hidden" }}>
        <Show when={showGraph()}>
          <div
            style={{
              flex: paneOpen() ? "0 0 38%" : "1",
              "min-width": "0",
              overflow: "hidden",
              "border-right": paneOpen() ? "1px solid #21262d" : "none",
            }}
          >
            <Show when={!root}>
              <div style={{ padding: "2rem", color: "#6e7681" }}>
                URL에 <code>?root=/path/to/repo</code>를 추가하세요.
              </div>
            </Show>
            <Show when={loading() && !graph()}>
              <div style={{ padding: "2rem", color: "#6e7681", "font-size": "13px" }}>Loading…</div>
            </Show>
            <Show when={graph()}>
              {(g) => (
                <GraphList
                  graph={g()}
                  commitMap={commitMap()}
                  cursorIdx={cursorIdx()}
                  searchMatchSet={searchMatchSet()}
                  currentMatchHash={currentMatchHash()}
                  onSelect={(_hash, idx) => {
                    setCursorIdx(idx)
                    setPaneOpen(true)
                  }}
                  hasMore={snapshot()?.hasMore ?? false}
                  loadingMore={loadingMore()}
                  onScrollNearBottom={() => void loadMore()}
                />
              )}
            </Show>
          </div>
        </Show>

        <Show when={paneOpen() && changesTarget()}>
          {(target) => (
            <div style={{ flex: "1", "min-width": "0", overflow: "hidden" }}>
              <ChangesView
                root={root}
                target={target()}
                refreshTick={refreshTick()}
                onClose={() => {
                  // CLI 대상이면 닫는 대신 graph 를 보여 준다 — 빈 화면이 남지 않게
                  if (fixedTarget) setShowGraph(true)
                  else setPaneOpen(false)
                }}
                toast={showToast}
                queue={reviewQueue()}
                setQueue={setReviewQueue}
              />
            </div>
          )}
        </Show>
      </div>

      {/* 브랜치 picker 오버레이 */}
      <Show when={pickerState().visible}>
        <Picker
          state={pickerState()}
          onStateChange={setPickerState}
          onApply={(pickOrder) => void applyPickerSelection(pickOrder)}
          onClose={() => setPickerState({ ...pickerState(), visible: false })}
        />
      </Show>

      {/* 토스트 */}
      <Show when={toast()}>
        {(t) => (
          <div
            style={{
              position: "fixed",
              bottom: "16px",
              right: "16px",
              background: "#1c2128",
              border: "1px solid #30363d",
              "border-radius": "6px",
              padding: "8px 14px",
              "font-size": "12px",
              color: "#c9d1d9",
              "z-index": "200",
            }}
          >
            {t()}
          </div>
        )}
      </Show>
    </div>
  )
}
