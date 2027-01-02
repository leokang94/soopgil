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
import { fetchSnapshot, putSelection, runFetch, saveSettings } from "./api.ts"
import { Picker } from "./branch-picker.tsx"
import { ChangesView } from "./changes/changes-view.tsx"
import { CommitDetailPanel, TargetDetailPanel } from "./commit-detail.tsx"
import { GraphList } from "./graph-list.tsx"
import { type Action, act } from "./input/actions.ts"
import { createDispatchHub, DispatchContext } from "./input/dispatch.ts"
import { attachInputRoot } from "./input/input-root.ts"
import type { KeyScope } from "./input/keymap.ts"
import { type NavState, navToSearch, parseNav } from "./nav-state.ts"
import { SettingsPanel } from "./settings-panel.tsx"
import { appearance, applyAppearance, dropThemeOverride } from "./theme-state.ts"
import "./app.css"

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

// ── App-internal history 깊이 추적 ───────────────────────────────────────────
// pushState 로 앱 안에서 쌓은 history 항목 수.
// 0 이면 뒤로가기가 앱 외부로 나갈 수 있으므로 replaceState 를 쓴다.
// 컴포넌트 재마운트 시에도 이 카운터가 유지되도록 모듈 스코프에 둔다.
let appPushDepth = 0

export function App() {
  const root = getRoot()
  const fixedTarget = viewTarget()
  const urlTarget = new URLSearchParams(window.location.search).get("target")
  // CLI 대상으로 열리면 Changes 가 전체 폭을 쓰고 graph 는 버튼으로 연다
  const [showGraph, setShowGraph] = createSignal(fixedTarget === null)
  const [paneOpen, setPaneOpen] = createSignal(fixedTarget !== null)
  // CLI 고정 대상이면 diff 모드로 시작한다. 그래프에서 고르면 항상 detail 에서 시작한다
  const [paneMode, setPaneMode] = createSignal<"detail" | "diff">(
    fixedTarget !== null ? "diff" : "detail",
  )
  // detail 패널에서 클릭한 파일 ID — diff 모드가 열릴 때 첫 선택에 쓴다
  // URL 복원 시에는 파일 경로가 여기 들어온다 (ChangesView 가 경로로도 매칭한다)
  const [paneInitialFileId, setPaneInitialFileId] = createSignal<string | null>(null)
  const [settingsOpen, setSettingsOpen] = createSignal(false)
  // SSE 이벤트마다 올라가는 값 — Changes pane 이 working 대상을 다시 읽는 신호
  const [refreshTick, setRefreshTick] = createSignal(0)
  // 작업 트리 commit 초안 — TargetDetailPanel 과 ChangesView 가 같은 signal 을 쓴다
  const [commitMsg, setCommitMsg] = createSignal("")
  const [reviewQueue, setReviewQueue] = createSignal<readonly ReviewComment[]>([])

  // narrow ⋯ 메뉴 열림 상태 (app-mobile-bar 용) — 로컬 UI 상태이므로 onClick 으로 토글
  const [appMobileMenuOpen, setAppMobileMenuOpen] = createSignal(false)

  // ≤640px 여부 — 그래프 2줄 행·모바일 bar·bottom sheet 에 쓴다
  const [isMobile, setIsMobile] = createSignal(window.matchMedia("(max-width: 640px)").matches)

  // URL에 sel 이 있지만 graph 에 없을 때 대상을 직접 지정하는 fallback
  const [pendingNavSel, setPendingNavSel] = createSignal<string | null>(null)

  const [snapshot, setSnapshot] = createSignal<RepoSnapshot | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [loadingMore, setLoadingMore] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [cursorIdx, setCursorIdx] = createSignal(-1)
  const [toast, setToast] = createSignal<string | null>(null)
  let toastTimer: number | undefined

  // 검색 상태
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

  // pane 이 보여 줄 대상 — CLI 고정 대상이 우선, 그 다음 URL 복원 pending sel, 마지막으로 graph 선택
  // pendingNavSel 이 있으면 selectedHash() 보다 우선한다 — graph 밖 커밋도 pane 이 열린다.
  // 사용자가 graph 에서 새 커밋을 고르면 pendingNavSel 이 명시적으로 해제된다.
  const changesTarget = createMemo((): ChangesTarget | null => {
    if (fixedTarget) return fixedTarget
    const hash = pendingNavSel() ?? selectedHash()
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
    if (cursorIdx() < 0 && result.data.commits.length > 0) {
      // 딥링크/새로고침 시 pendingNavSel 로 그래프 행 인덱스를 직접 계산한다.
      // async 함수 안에서 reactive memo(graph())를 읽으면 reactive 소유자 밖에서의
      // 읽기가 되어 stale 값을 돌려줄 수 있으므로 result.data 로 직접 계산한다.
      const pending = pendingNavSel()
      if (pending) {
        const gc: GraphCommit[] = result.data.commits.map((c) => ({
          hash: c.hash,
          parents: c.parents,
          date: c.commitDate,
        }))
        const builtGraph = buildGraph(gc)
        const pendingIdx = builtGraph.rows.findIndex((r) => r.hash === pending)
        if (pendingIdx >= 0) {
          setCursorIdx(pendingIdx)
          setPendingNavSel(null)
        } else {
          setCursorIdx(0)
        }
      } else {
        setCursorIdx(0)
      }
    }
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

  // ── 좁은 뷰포트 추적 ──────────────────────────────────────────────────────

  const [isNarrow, setIsNarrow] = createSignal(false)

  createEffect(
    () => null,
    () => {
      const mq = window.matchMedia("(max-width: 900px)")
      setIsNarrow(mq.matches)
      const handler = (e: MediaQueryListEvent) => setIsNarrow(e.matches)
      mq.addEventListener("change", handler)
      onCleanup(() => mq.removeEventListener("change", handler))
    },
  )

  // ── 모바일(≤640px) 추적 ────────────────────────────────────────────────────

  createEffect(
    () => null,
    () => {
      const mq = window.matchMedia("(max-width: 640px)")
      setIsMobile(mq.matches)
      const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
      mq.addEventListener("change", handler)
      onCleanup(() => mq.removeEventListener("change", handler))
    },
  )

  // ── URL 내비게이션 헬퍼 ────────────────────────────────────────────────────
  // fixedTarget(CLI 모드)에서는 URL nav 를 쓰지 않는다 — view/rev/range/target/t/root 는 그대로 보존한다.

  // 현재 선택 커밋 sel 값 — UNCOMMITTED 포함. pendingNavSel 이 우선이다(changesTarget 과 일치)
  function currentSel(): string | null {
    return pendingNavSel() ?? selectedHash()
  }

  function pushNavState(nav: NavState) {
    appPushDepth++
    history.pushState(
      { soopgilDepth: appPushDepth },
      "",
      `?${navToSearch(window.location.search, nav)}`,
    )
  }

  function replaceNavState(nav: NavState) {
    // depth 는 그대로 — replaceState 는 stack 을 늘리지 않는다
    history.replaceState(
      { soopgilDepth: appPushDepth },
      "",
      `?${navToSearch(window.location.search, nav)}`,
    )
  }

  // URL 에서 내비게이션 상태를 복원한다 — popstate 와 초기 로드 양쪽에서 호출한다
  function applyNavFromURL() {
    if (fixedTarget) return // CLI 고정 대상은 URL nav 를 쓰지 않는다
    // changesTarget 변경 effect 가 복원된 mode 를 덮어쓰지 않도록 flag 를 세운다
    _skipPaneModeReset = true
    const nav = parseNav(window.location.search)
    switch (nav.kind) {
      case "graph":
        setPendingNavSel(null)
        setPaneOpen(false)
        setShowGraph(true)
        _skipPaneModeReset = false // graph 복원은 reset 이 없으므로 즉시 해제
        break
      case "detail": {
        const g = graph()
        const idx = g ? g.rows.findIndex((r) => r.hash === nav.sel) : -1
        if (idx >= 0) {
          setCursorIdx(idx)
          setPendingNavSel(null)
        } else {
          // graph 에 없으면 pending 으로 대상을 고정한다
          setPendingNavSel(nav.sel)
        }
        // detail 복원 시 graph 를 항상 보여 준다 — diff 에서 뒤로가기 시 graph 가 사라지는 문제 수정
        setShowGraph(true)
        setPaneMode("detail")
        setPaneInitialFileId(null)
        setPaneOpen(true)
        break
      }
      case "diff": {
        const g = graph()
        const idx = g ? g.rows.findIndex((r) => r.hash === nav.sel) : -1
        if (idx >= 0) {
          setCursorIdx(idx)
          setPendingNavSel(null)
        } else {
          setPendingNavSel(nav.sel)
        }
        // group + file 로 full id 를 재조립 — group 없는 구 URL 은 경로만 전달해 path fallback 유지
        const fileId =
          nav.group !== null && nav.file !== null ? `${nav.group}:${nav.file}` : nav.file
        setPaneInitialFileId(fileId)
        setPaneMode("diff")
        setShowGraph(false)
        setPaneOpen(true)
        break
      }
    }
  }

  // 뒤로가기 로직 — 앱 안에 history 가 있으면 history.back(), 없으면 replaceState
  function goBack(parentNav: NavState) {
    if (appPushDepth > 0) {
      history.back()
      // popstate 에서 depth 를 줄이고 화면도 맞춘다
    } else {
      replaceNavState(parentNav)
      applyNavFromURL()
    }
  }

  // ── popstate 리스너 ────────────────────────────────────────────────────────

  createEffect(
    () => null,
    () => {
      const onPopState = (e: PopStateEvent) => {
        const depth = typeof e.state?.soopgilDepth === "number" ? e.state.soopgilDepth : 0
        // depth 는 이 history 항목을 쌓을 때 기록한 appPushDepth 그대로다.
        // depth=0: 초기 replaceState → goBack 은 replaceState 를 쓴다.
        // depth=1: 첫 pushState 항목 → goBack 은 history.back() 을 쓴다.
        appPushDepth = depth
        applyNavFromURL()
      }
      window.addEventListener("popstate", onPopState)
      onCleanup(() => window.removeEventListener("popstate", onPopState))
    },
  )

  // ── 초기 URL 복원 ──────────────────────────────────────────────────────────
  // 새로고침·딥링크 모두 같은 화면을 연다.
  // 그래프가 아직 없어도 pane 과 mode 를 미리 설정하면 로드 후 자동으로 열린다.
  if (!fixedTarget) {
    const initNav = parseNav(window.location.search)
    if (initNav.kind !== "graph") {
      setPaneMode(initNav.kind === "diff" ? "diff" : "detail")
      setPaneOpen(true)
      if (initNav.kind === "diff") {
        setShowGraph(false)
        // group + file 로 full id 를 재조립 — group 없는 구 URL 은 path fallback 유지
        const fileId =
          initNav.group !== null && initNav.file !== null
            ? `${initNav.group}:${initNav.file}`
            : initNav.file
        setPaneInitialFileId(fileId)
      }
      // sel 은 그래프 로드 후 적용한다 — loadSnapshot 완료 effect 에서 처리한다
      setPendingNavSel(initNav.sel)
    }
    // soopgilDepth 가 있으면 모듈 변수를 복원한다 — 없으면 replaceState 로 초기 depth 를 기록한다.
    // 새로고침 후 appPushDepth 가 0 으로 초기화되면 뒤로가기가 history.back() 대신 replaceState 를 써
    // 이전 항목이 중복 추가될 수 있다.
    if (typeof history.state?.soopgilDepth === "number") {
      appPushDepth = history.state.soopgilDepth
    } else {
      history.replaceState({ soopgilDepth: 0 }, "", window.location.href)
    }
  }

  // 좁은 뷰포트에서는 graph 와 Changes 중 하나만 보인다 — Changes 가 열려 있으면 graph 를 가린다.
  // showGraph 는 건드리지 않으므로 넓게 돌아오면 Expand/Collapse 상태가 그대로 살아난다
  const graphVisible = () => showGraph() && !(isNarrow() && paneOpen())

  // ── pane 모드 조작 ─────────────────────────────────────────────────────────

  // URL 복원(applyNavFromURL) 중에 true — changesTarget 변경 effect 가 mode 리셋을 건너뛴다.
  // 복원된 mode 를 새 커밋 선택과 동일하게 초기화하지 않도록 한다.
  let _skipPaneModeReset = false

  // 새 commit/대상을 고르면 항상 detail 에서 시작한다.
  // URL 복원 중(_skipPaneModeReset)이면 리셋을 건너뛴다 — applyNavFromURL 이 이미 mode 를 설정했다.
  createEffect(
    () => changesTarget(),
    (next, prev) => {
      if (prev === undefined || prev === null) return
      const revOf = (t: typeof next) => (!t ? null : t.kind === "commit" ? t.rev : t.kind)
      if (revOf(next) === revOf(prev)) return
      if (_skipPaneModeReset) {
        _skipPaneModeReset = false
        return
      }
      setPaneMode("detail")
      setPaneInitialFileId(null)
      if (!fixedTarget) setShowGraph(true)
    },
  )

  // ✕ 버튼 — history 뒤로가기 없이 pane 만 닫는다. URL 을 graph 상태로 replaceState 한다.
  // (Esc·‹ 는 `back` 액션으로 goBack 을 호출해 history.back() 을 쓴다.)
  function handlePaneClose() {
    setPendingNavSel(null)
    setShowGraph(true)
    if (!fixedTarget) {
      setPaneOpen(false)
      replaceNavState({ kind: "graph" })
    }
  }

  // 서버의 file ID 는 "${group}:${path}" — group 과 path 를 분리해 URL 파라미터에 따로 저장한다.
  // 구 URL(file 만 있고 group 없음)은 path-only fallback 으로 계속 동작한다.
  function fileIdParts(fileId: string): { file: string; group: string | null } {
    const c = fileId.indexOf(":")
    return c >= 0
      ? { group: fileId.slice(0, c), file: fileId.slice(c + 1) }
      : { group: null, file: fileId }
  }

  function handleSelectFile(fileId: string) {
    setPaneInitialFileId(fileId)
    setPaneMode("diff")
    setShowGraph(false)
    if (!fixedTarget) {
      const sel = currentSel()
      if (sel) pushNavState({ kind: "diff", sel, ...fileIdParts(fileId) })
    }
  }

  // diff 안에서 파일을 옮기면(j/k·swipe·목록) 같은 화면이므로 history 를 늘리지 않고 URL 만 맞춘다
  function handleShownFile(fileId: string) {
    if (fixedTarget || paneMode() !== "diff") return
    const sel = currentSel()
    if (sel) replaceNavState({ kind: "diff", sel, ...fileIdParts(fileId) })
  }

  // graph 커서 인덱스를 설정하고 pendingNavSel 을 해제한다.
  // pane 이 열려 있으면 URL 의 sel 도 교체한다(replaceState — keystroke 마다 쌓지 않는다).
  function applyGraphSelect(idx: number) {
    const g = graph()
    if (!g) return
    setCursorIdx(idx)
    setPendingNavSel(null)
    if (!fixedTarget && paneOpen()) {
      const hash = g.rows[idx]?.hash
      if (hash) replaceNavState({ kind: "detail", sel: hash })
    }
  }

  function handleSelectHash(hash: string) {
    const g = graph()
    if (!g) return
    const idx = g.rows.findIndex((r) => r.hash === hash)
    if (idx >= 0) {
      applyGraphSelect(idx)
      setPaneInitialFileId(null)
    }
  }

  function handleBackToDetail() {
    setPaneMode("detail")
    setPaneInitialFileId(null)
    // fixedTarget 포함 항상 graph 를 표시한다 — detail 복귀 시 side-by-side 레이아웃이 살아난다
    setShowGraph(true)
    if (!fixedTarget) {
      const sel = currentSel()
      if (sel) goBack({ kind: "detail", sel })
    }
  }

  // ── 토스트 ─────────────────────────────────────────────────────────────────

  function showToast(msg: string) {
    setToast(msg)
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => setToast(null), 2000)
  }

  // ── appearance 토글 (t 키) ─────────────────────────────────────────────────
  // 화면은 바로 바꾸고 config 저장은 뒤에서 한다 — 키 반응이 서버 왕복을 기다리지 않는다.
  // appearance 키만 보내 다른 설정을 덮지 않고, 저장을 한 줄로 세워 마지막 선택이 마지막에 쓰인다
  const NEXT_APPEARANCE = { system: "light", light: "dark", dark: "system" } as const
  let appearanceSave: Promise<void> = Promise.resolve()
  function cycleAppearance() {
    const next = NEXT_APPEARANCE[appearance()]
    applyAppearance(next)
    showToast(`Appearance: ${next}`)
    appearanceSave = appearanceSave.then(async () => {
      const r = await runFetch(saveSettings({ appearance: next }))
      if (r.ok) dropThemeOverride(["appearance"])
      else showToast(`Appearance 를 저장하지 못했습니다 — t 로 다시 시도 (${r.error})`)
    })
  }

  // ── 검색 ───────────────────────────────────────────────────────────────────

  function commitSearch() {
    const q = searchInputRef?.value ?? searchInput()
    setSearchQuery(q)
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
    applyGraphSelect(matches[idx] ?? cursor)
  }

  function clearSearch() {
    setSearchQuery("")
    setSearchInput("")
    setSearchMatchIdx(0)
    searchInputRef?.blur()
  }

  function navigateSearch(step: 1 | -1) {
    const matches = searchMatches()
    if (matches.length === 0) return
    const newIdx = stepMatch(matches.length, searchMatchIdx(), step)
    setSearchMatchIdx(newIdx)
    const rowIdx = matches[newIdx]
    if (rowIdx != null) applyGraphSelect(rowIdx)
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

  // ── 포커스 스코프 ──────────────────────────────────────────────────────────
  // pane 열림 여부와 함께 실제 포커스 위치를 확인한다.
  // 그래프 패널에 포커스가 있으면 detail pane 이 열려 있어도 graph 스코프를 반환한다.

  function getKeyScope(): KeyScope {
    if (settingsOpen() || pickerState().visible) return "picker"
    if (paneOpen() && paneMode() === "diff") return "diff"
    if (paneOpen()) {
      // 그래프 패널(.app-graph-pane)에 포커스가 있으면 graph 스코프로 처리한다
      const focused = document.activeElement
      if (focused && appRootRef) {
        const graphPane = appRootRef.querySelector(".app-graph-pane")
        if (graphPane?.contains(focused)) return "graph"
      }
      return "detail"
    }
    return "graph"
  }

  // ── dispatch 허브 ──────────────────────────────────────────────────────────
  // 앱 레벨 핸들러를 등록한다. ChangesView·CommitDetailPanel·TargetDetailPanel 은
  // 마운트 중에 자신의 핸들러를 등록(LIFO 우선순위)한다.

  const hub = createDispatchHub()

  createEffect(
    () => null,
    () => {
      const unregister = hub.register((action: Action): boolean => {
        switch (action.type) {
          case "openCommit": {
            // 그래프 행 클릭 — rev 로 커서 인덱스를 찾아 pane 을 연다
            const g = graph()
            if (!g) return true
            const idx = g.rows.findIndex((r) => r.hash === action.rev)
            if (idx >= 0) setCursorIdx(idx)
            if (idx >= 0) setPendingNavSel(null) // 사용자가 graph 에서 선택 — pending 해제
            setPaneOpen(true)
            if (!fixedTarget) {
              const hash = idx >= 0 ? action.rev : selectedHash()
              if (hash) pushNavState({ kind: "detail", sel: hash })
            }
            return true
          }
          case "openSelected": {
            // Enter — 포커스된 커밋을 열어 detail pane 을 연다
            if (cursorIdx() < 0) return true
            setPendingNavSel(null)
            setPaneOpen(true)
            if (!fixedTarget) {
              const hash = selectedHash()
              if (hash) pushNavState({ kind: "detail", sel: hash })
            }
            return true
          }
          case "moveCursor": {
            const g = graph()
            if (!g) return true
            const next = Math.max(0, Math.min(g.rows.length - 1, cursorIdx() + action.delta))
            // applyGraphSelect: pendingNavSel 해제 + pane 열림 시 URL replaceState
            applyGraphSelect(next)
            return true
          }
          case "back":
            // 설정·picker 가 열린 경우 먼저 닫는다
            if (settingsOpen()) {
              setSettingsOpen(false)
              return true
            }
            if (pickerState().visible) {
              setPickerState({ ...pickerState(), visible: false })
              return true
            }
            // 그래프 검색이 활성인 경우 검색을 지운다
            if (searchQuery()) {
              clearSearch()
              return true
            }
            // diff 모드에서 뒤로 → detail 로 (fixedTarget 포함)
            if (paneOpen() && paneMode() === "diff") {
              handleBackToDetail()
              return true
            }
            // pane 닫기 — Esc·‹ 는 history.back() 으로 이동한다(✕ 의 replaceState 와 구분)
            if (paneOpen() && !fixedTarget) {
              setPendingNavSel(null)
              setPaneOpen(false)
              setShowGraph(true)
              goBack({ kind: "graph" })
              return true
            }
            // fixedTarget detail 모드에서 Esc → graph 를 보여 준다(pane 은 유지)
            if (paneOpen()) setShowGraph(true)
            return true
          case "openSheet":
            // 모바일 메뉴가 열려 있으면 함께 닫는다
            setAppMobileMenuOpen(false)
            if (action.sheet === "branches") openPickerOverlay()
            else if (action.sheet === "settings") setSettingsOpen(true)
            return true
          case "openSearch":
            searchInputRef?.focus()
            return true
          case "stepSearchMatch":
            navigateSearch(action.delta)
            return true
          case "cycleAppearance":
            cycleAppearance()
            return true
          case "focusToggle":
            void applyFocusToggle()
            return true
          case "cursorFirst":
            applyGraphSelect(0)
            return true
          case "cursorLast": {
            const g = graph()
            if (g) applyGraphSelect(g.rows.length - 1)
            return true
          }
          case "copySearchMatch":
            // 확정된 검색이 없으면 처리하지 않아 Ctrl+Y 의 기본 동작을 막지 않는다
            if (!searchQuery()) return false
            copySearchMatch()
            return true
          case "copy":
            void navigator.clipboard
              .writeText(action.text)
              .then(() => showToast(`복사됨: ${action.label ?? action.text.slice(0, 50)}`))
            setAppMobileMenuOpen(false)
            return true
          // 아래 타입들은 ChangesView·CommitDetailPanel·TargetDetailPanel 이 처리한다.
          // 핸들러가 없으면 false 를 반환해 "처리 안 됨" 상태로 남긴다.
          case "stepFile":
          case "stepHunk":
          case "openDiffSearch":
          case "stepDiffMatch":
          case "toggleDiffMode":
          case "toggleWrap":
          case "toggleExpand":
          case "openEditorFile":
          case "commentLine":
          case "commentFile":
          case "lineAction":
          case "stage":
          case "unstage":
          case "discard":
          case "openFile":
            return false
        }
      })
      onCleanup(unregister)
    },
  )

  // ── 통합 입력 루트 ──────────────────────────────────────────────────────────
  // keymap 에 등록된 키를 스코프에 따라 dispatch 한다.
  // ref 는 JSX return 에서 설정하고, 여기서는 createEffect 로 attachInputRoot 를 호출한다
  let appRootRef!: HTMLDivElement
  createEffect(
    () => null,
    () => {
      const detach = attachInputRoot(appRootRef, {
        getScope: getKeyScope,
        dispatch: () => hub.dispatch.bind(hub),
        enableActiveStyles: true,
      })
      onCleanup(detach)
    },
  )

  // ── 렌더링 ─────────────────────────────────────────────────────────────────

  const selLabel = () => viewLabel(snapshot()?.selection.branches)
  const repoName = () => snapshot()?.root.split("/").at(-1) ?? root.split("/").at(-1) ?? "soopgil"
  const branchName = () => snapshot()?.branch ?? "(detached)"

  return (
    <DispatchContext value={hub}>
      <div class="app-root" data-graph-only={!paneOpen() ? "true" : undefined} ref={appRootRef}>
        {/* 모바일 최상단 바 — ≤640px 에서 pane 열림 시 헤더·검색 대신 표시 */}
        <Show when={isMobile() && paneOpen()}>
          <div class="app-mobile-bar">
            {/* ‹ 뒤로 — pane 모드에 따라 detail/graph 로 돌아간다 */}
            <button
              type="button"
              class="btn btn-quiet"
              aria-label="뒤로"
              {...act({ type: "back" })}
            >
              ‹
            </button>
            <span class="app-mobile-bar-title">
              {changesTarget()?.kind === "working"
                ? "작업 트리"
                : (snapshot()?.commits.find((c) => c.hash === currentSel())?.subject ??
                  currentSel()?.slice(0, 7) ??
                  "")}
            </span>
            {/* ⋯ 오버플로 메뉴 — SHA 복사, 설정 열기 등 */}
            {/* 메뉴 열림/닫힘은 로컬 UI 상태이므로 onClick 으로 토글한다 */}
            <div class="app-mobile-menu-wrap">
              <button
                type="button"
                class="btn btn-quiet"
                aria-label="더 보기"
                aria-expanded={appMobileMenuOpen() ? "true" : "false"}
                onClick={() => setAppMobileMenuOpen(!appMobileMenuOpen())}
              >
                ⋯
              </button>
              <Show when={appMobileMenuOpen()}>
                <div class="app-mobile-menu">
                  <Show when={paneMode() !== "diff" && currentSel()}>
                    {(sel) => (
                      <button
                        type="button"
                        class="btn"
                        {...act({ type: "copy", text: sel(), label: sel().slice(0, 7) })}
                      >
                        SHA 복사
                      </button>
                    )}
                  </Show>
                  <button
                    type="button"
                    class="btn"
                    {...act({ type: "openSheet", sheet: "settings" })}
                  >
                    Settings
                  </button>
                  <button
                    type="button"
                    class="btn"
                    {...act({ type: "openSheet", sheet: "branches" })}
                  >
                    Branches
                  </button>
                </div>
              </Show>
            </div>
          </div>
        </Show>

        {/* 헤더 — 모바일 pane 열림 시 JS 조건으로 숨긴다 */}
        <Show when={!isMobile() || !paneOpen()}>
          <header class="app-header">
            <span class="app-header-repo">{repoName()}</span>
            <span class="app-header-branch mono">{branchName()}</span>
            <span class="app-header-sel">{selLabel()}</span>
            <div class="app-header-spacer" />
            <Show when={loading()}>
              <span class="app-header-loading">Loading…</span>
            </Show>
            <button type="button" class="btn" {...act({ type: "openSheet", sheet: "branches" })}>
              Branches
            </button>
            <button
              type="button"
              class="btn btn-quiet"
              aria-label="Cycle appearance"
              title="t — appearance: system → light → dark"
              {...act({ type: "cycleAppearance" })}
            >
              {appearance() === "light" ? "☀︎" : appearance() === "dark" ? "☽" : "◑"}
            </button>
            <button
              type="button"
              class="btn"
              aria-label="Settings"
              title=", — 설정"
              {...act({ type: "openSheet", sheet: "settings" })}
            >
              Settings
            </button>
          </header>
        </Show>

        {/* 에러 배너 */}
        <Show when={error()}>
          {(e) => (
            <div class="app-error">
              <span>⚠ {e()}</span>
              {/* 에러 닫기는 로컬 UI 상태 변경이므로 onClick 을 유지한다 */}
              <button
                type="button"
                class="btn btn-quiet"
                aria-label="에러 닫기"
                onClick={() => setError(null)}
              >
                ✕
              </button>
            </div>
          )}
        </Show>

        {/* 검색 바 — 모바일 pane 열림 시 숨긴다 */}
        <Show when={!isMobile() || !paneOpen()}>
          <div class="app-search">
            <svg
              class="app-search-icon"
              viewBox="0 0 14 14"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <circle cx="5.5" cy="5.5" r="4" />
              <line x1="9" y1="9" x2="13" y2="13" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              value={searchInput()}
              onInput={(e) => setSearchInput(e.currentTarget.value)}
              placeholder={`커밋 찾기 · ${scopeLabel(searchScope())}`}
              class="app-search-input"
              onKeyDown={(e) => {
                // 검색 input 에서의 특수 키 — keymap 우회, 여기서만 처리한다
                e.stopPropagation()
                if (e.isComposing) return
                switch (e.key) {
                  case "Tab":
                    e.preventDefault()
                    setSearchScope(nextScope(searchScope()))
                    break
                  case "Enter":
                    e.preventDefault()
                    commitSearch()
                    searchInputRef?.blur()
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
              }}
            />
            <Show when={searchQuery() && searchMatches().length > 0}>
              <span class="num app-search-count">
                {searchMatchIdx() + 1}/{searchMatches().length}
              </span>
            </Show>
            <Show when={searchQuery() && searchMatches().length === 0}>
              <span class="app-search-nomatch">매치 없음</span>
            </Show>
            {/* 검색 지우기 ✕ — 로컬 UI 상태 변경이므로 onClick 을 유지한다 */}
            <Show when={searchQuery()}>
              <button
                type="button"
                class="btn btn-quiet app-search-clear"
                onClick={clearSearch}
                aria-label="검색 지우기"
              >
                ✕
              </button>
            </Show>
          </div>
        </Show>

        {/* 본문: 그래프 | detail pane | diff pane */}
        <div class="app-body">
          <Show when={graphVisible()}>
            <div
              class={paneOpen() ? "app-graph-pane app-graph-pane-split" : "app-graph-pane"}
              style={{ flex: "1" }}
            >
              <Show when={!root}>
                <div class="app-state-hint">
                  URL에 <code>?root=/path/to/repo</code>를 추가하세요.
                </div>
              </Show>
              <Show when={loading() && !graph()}>
                <div class="app-state-hint">Loading…</div>
              </Show>
              <Show when={graph()}>
                {(g) => (
                  <GraphList
                    graph={g()}
                    commitMap={commitMap()}
                    cursorIdx={cursorIdx()}
                    searchMatchSet={searchMatchSet()}
                    currentMatchHash={currentMatchHash()}
                    isNarrow={isMobile()}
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
              <Show
                when={paneMode() === "diff"}
                fallback={
                  <div class="cd-wrap">
                    {(() => {
                      const t = target()
                      if (t.kind === "commit") {
                        return (
                          <CommitDetailPanel
                            root={root}
                            rev={t.rev}
                            refreshTick={refreshTick()}
                            onClose={handlePaneClose}
                            onSelectFile={handleSelectFile}
                            onSelectHash={handleSelectHash}
                            toast={showToast}
                            isNarrow={isMobile()}
                          />
                        )
                      }
                      return (
                        <TargetDetailPanel
                          root={root}
                          target={t}
                          refreshTick={refreshTick()}
                          onClose={handlePaneClose}
                          onSelectFile={handleSelectFile}
                          toast={showToast}
                          commitMsg={commitMsg}
                          onCommitMsgChange={setCommitMsg}
                          isNarrow={isMobile()}
                        />
                      )
                    })()}
                  </div>
                }
              >
                {/* diff 모드: ChangesView 가 전체 폭을 쓴다 */}
                <div class="cv-wrap">
                  <ChangesView
                    root={root}
                    target={target()}
                    refreshTick={refreshTick()}
                    onClose={handlePaneClose}
                    onBack={handleBackToDetail}
                    initialFileId={paneInitialFileId() ?? undefined}
                    toast={showToast}
                    queue={reviewQueue()}
                    setQueue={setReviewQueue}
                    expanded={true}
                    onToggleExpand={undefined}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onCycleAppearance={cycleAppearance}
                    urlTargetId={urlTarget ?? undefined}
                    commitMsg={commitMsg}
                    onCommitMsgChange={setCommitMsg}
                    isNarrow={isMobile()}
                    onShownFileChange={handleShownFile}
                    isOverlayOpen={() => settingsOpen() || pickerState().visible}
                  />
                </div>
              </Show>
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

        <Show when={settingsOpen()}>
          <SettingsPanel onClose={() => setSettingsOpen(false)} toast={showToast} />
        </Show>

        <Show when={toast()}>{(t) => <div class="app-toast elevated pop-in">{t()}</div>}</Show>
      </div>
    </DispatchContext>
  )
}
