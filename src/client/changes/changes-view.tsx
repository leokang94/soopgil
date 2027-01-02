// Changes view — 파일 목록·diff·작업 트리 조작(M4)·review(M5).
// 키 입력은 keymap + dispatch hub 로 처리한다 — input-root 가 #app 에서 위임받아 hub 에 넘긴다.
import type { Effect } from "effect"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type {
  ChangeFile,
  ChangeGroup,
  ChangesSnapshot,
  ChangesTarget,
} from "../../shared/changes.ts"
import {
  contextByOldLine,
  type DiffRow,
  EXPAND_STEP,
  type Expand,
  expandRows,
  findMatches,
  hunkPatch,
  parseDiff,
} from "../../shared/diff.ts"
import { buildTree, visibleOrder } from "../../shared/filetree.ts"
import {
  commentAnchorRowId,
  makeComment,
  makeFileComment,
  type ReviewComment,
  reviewMessage,
  type Selection,
  selectedIds,
  selectionLastRowId,
  selectRange,
} from "../../shared/review.ts"
import type { ReviewTargetEncoded } from "../../shared/schemas.ts"
import { stepMatch } from "../../shared/search.ts"
import {
  type ApiError,
  applyPatch,
  blobUrl,
  commitIndex,
  discardFiles,
  fetchChanges,
  fetchClientConfig,
  fetchDiff,
  fetchReviewTargets,
  openInEditor,
  runFetch,
  sendReview,
  stagePaths,
  unstagePaths,
} from "../api.ts"
import { type Action, act } from "../input/actions.ts"
import { useDispatch } from "../input/dispatch.ts"
import { DiffView, type HunkAction, type InlineComment } from "./diff-view.tsx"
import { type FileGroup, FileList, type FilesMode } from "./file-list.tsx"
import "./changes.css"

const MODE_KEY = "soopgil.diffMode"
const WRAP_KEY = "soopgil.wrapLines"
// 파일 목록이 diff 위로 쌓이는 폭(changes.css 의 @container 720px)에서는 split 의 두 절반이 코드를 담지 못한다 —
// 그 동안만 저장된 선택과 관계없이 unified 로 그린다. 넓은 화면의 기존 동작은 바꾸지 않는다
const SPLIT_MIN_WIDTH = 720
const TARGET_KEY = "soopgil.reviewTarget"
// 파일 전체를 context 로 받아 숨은 줄을 펼칠 때 쓴다
const WHOLE_FILE = 999_999

const GROUP_ORDER: readonly ChangeGroup[] = [
  "conflict",
  "staged",
  "unstaged",
  "untracked",
  "commit",
]
const GROUP_LABEL: Record<ChangeGroup, string> = {
  conflict: "Conflicts",
  staged: "Staged",
  unstaged: "Unstaged",
  untracked: "Untracked",
  commit: "Files",
}

export interface ChangesViewProps {
  readonly root: string
  readonly target: ChangesTarget
  // SSE 로 작업 트리·ref 가 바뀔 때마다 증가 — working 대상을 다시 읽는다
  readonly refreshTick: number
  readonly onClose: () => void
  readonly toast: (message: string) => void
  // review queue 는 대상(commit)을 옮겨 다녀도 유지되도록 App 이 들고 있다
  readonly queue: readonly ReviewComment[]
  readonly setQueue: (queue: readonly ReviewComment[]) => void
  // 펼치면 graph pane 을 숨기고 Files + diff 가 화면 전체를 쓴다.
  // 좁은 뷰포트처럼 한 번에 한 pane 만 보일 때는 undefined — 버튼과 z 키를 없앤다
  readonly expanded: boolean
  readonly onToggleExpand: (() => void) | undefined
  // pane 이 키를 삼키므로(stopPropagation) 설정 메뉴 단축키를 App 으로 넘긴다
  readonly onOpenSettings: () => void
  readonly onCycleAppearance: () => void
  // CLI --target <id> 가 URL 에 심어 놓은 초기 review target ID
  readonly urlTargetId?: string
  // diff 모드에서 Esc/뒤로 버튼 → detail 모드로 돌아간다. 없으면 onClose 를 호출한다
  readonly onBack?: () => void
  // detail 패널에서 고른 파일 — diff 모드 첫 로드 때 이 파일을 우선 선택한다
  readonly initialFileId?: string
  // App 이 소유하는 작업 트리 commit 초안 — detail ↔ diff 모드 전환에서 유지된다
  readonly commitMsg: () => string
  readonly onCommitMsgChange: (msg: string) => void
  // ≤640px 모바일 레이아웃 여부 — bottom bar·bottom sheet·hint 숨김 등을 제어한다
  readonly isNarrow: boolean
  // 보이는 파일이 바뀔 때마다(j/k·swipe·목록) 알린다 — App 이 URL 의 file 을 맞춰 새로고침·공유가 지금 파일을 연다
  readonly onShownFileChange?: (fileId: string) => void
  // Settings·branches picker 같은 최상위 overlay 가 열린 동안 true — back 을 소비하지 않아 overlay 가 먼저 닫힌다
  readonly isOverlayOpen?: () => boolean
}

interface PatchState {
  readonly fileId: string
  readonly patch: string
  readonly truncated: boolean
  readonly rows: readonly DiffRow[]
}

interface Confirm {
  readonly title: string
  readonly body: string
  readonly run: () => Promise<void>
}

// rename 은 old·new 두 경로를 함께 stage/unstage 해야 index 에서 짝이 맞는다
const pathsOf = (f: ChangeFile) => (f.oldPath ? [f.oldPath, f.path] : [f.path])

function groupFiles(files: readonly ChangeFile[]) {
  return GROUP_ORDER.map((group) => ({
    group,
    files: files.filter((f) => f.group === group),
  })).filter((g) => g.files.length > 0)
}

export function ChangesView(props: ChangesViewProps) {
  let pane!: HTMLDivElement
  let searchInput: HTMLInputElement | undefined
  let commentInput: HTMLTextAreaElement | undefined

  const [snap, setSnap] = createSignal<ChangesSnapshot | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [selectedId, setSelectedId] = createSignal<string | null>(null)
  createEffect(selectedId, (id) => {
    if (id) props.onShownFileChange?.(id)
  })
  const [patch, setPatch] = createSignal<PatchState | null>(null)
  const [full, setFull] = createSignal<ReadonlyMap<number, DiffRow> | null>(null)
  const [expand, setExpand] = createSignal<ReadonlyMap<string, Expand>>(new Map())
  const [mode, setMode] = createSignal<"unified" | "split">(
    localStorage.getItem(MODE_KEY) === "split" ? "split" : "unified",
  )
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [matchIdx, setMatchIdx] = createSignal(-1)
  const [reveal, setReveal] = createSignal<{ rowId: string; n: number } | null>(null)
  const [sel, setSel] = createSignal<Selection | null>(null)
  const [comment, setComment] = createSignal<{ file: boolean } | null>(null)
  const [commentText, setCommentText] = createSignal("")
  // 편집 중인 queue 항목 index (null = 새 comment)
  const [editingQueueIndex, setEditingQueueIndex] = createSignal<number | null>(null)
  const [targets, setTargets] = createSignal<readonly ReviewTargetEncoded[]>([])
  const [targetId, setTargetId] = createSignal(localStorage.getItem(TARGET_KEY) ?? "clipboard")

  // URL target 은 대상이 로드됐을 때 한 번만 반영한다 — localStorage 에는 쓰지 않는다
  let urlTargetApplied = false
  createEffect(
    () => targets(),
    (loaded) => {
      if (urlTargetApplied || !props.urlTargetId || loaded.length === 0) return
      // 목록에 없는 id 를 고르면 select 에 맞는 option 이 없고 Send 가 없는 대상으로 간다
      if (loaded.some((t) => t.id === props.urlTargetId)) setTargetId(props.urlTargetId)
      urlTargetApplied = true
    },
  )
  const [confirm, setConfirm] = createSignal<Confirm | null>(null)
  const [filesMode, setFilesMode] = createSignal<FilesMode>("tree")
  const [collapsed, setCollapsed] = createSignal<ReadonlyMap<string, ReadonlySet<string>>>(
    new Map(),
  )

  // 컨테이너 너비 추적 — split 모드 자동 폴백에 쓴다
  const [cvWidth, setCvWidth] = createSignal(800)
  // 좁은 뷰에서 사이드바 접기
  const [sideCollapsed, setSideCollapsed] = createSignal(false)
  // 모바일 bottom sheet 상태
  const [filesSheetOpen, setFilesSheetOpen] = createSignal(false)
  const [reviewSheetOpen, setReviewSheetOpen] = createSignal(false)
  // 긴 줄 줄 바꿈 — 기본 off(지금까지의 가로 스크롤), 화면 크기와 무관하게 localStorage 로 유지
  const [wrapLines, setWrapLines] = createSignal(localStorage.getItem(WRAP_KEY) === "on")
  // narrow ⋯ 메뉴 열림 상태
  const [mobileMenuOpen, setMobileMenuOpen] = createSignal(false)

  // 초기 모드를 config 에서 한 번 읽는다 — 이후 변경은 세션 메모리에만 남는다
  void runFetch(fetchClientConfig()).then((result) => {
    if (result.ok) setFilesMode(result.data.files)
  })

  const isWorking = () => props.target.kind === "working"
  const files = () => snap()?.files ?? []
  const current = createMemo(() => files().find((f) => f.id === selectedId()) ?? null)
  const repoName = () => props.root.split("/").at(-1) ?? props.root

  // pane 이 마운트된 뒤 너비를 추적한다 — pane ref 는 JSX return 에서 설정되므로 의존성 없는 effect 로 감싼다
  createEffect(
    () => null,
    () => {
      setCvWidth(pane.clientWidth)
      const ro = new ResizeObserver(() => setCvWidth(pane.clientWidth))
      ro.observe(pane)
      onCleanup(() => ro.disconnect())
    },
  )

  // localStorage 의 선택은 그대로 두고, 좁은 동안만 unified 로 그린다
  const splitBlocked = createMemo(() => cvWidth() < SPLIT_MIN_WIDTH)
  const effectiveMode = () => (splitBlocked() ? "unified" : mode())

  const groups = createMemo<readonly FileGroup[]>(() =>
    groupFiles(files()).map((g) => ({ ...g, label: GROUP_LABEL[g.group] })),
  )
  // 화면 순서 — j/k 이동이 그룹을 넘어간다; Tree 모드에서는 접힌 디렉터리 아래를 건너뛴다.
  // 첫 선택도 이 순서를 따라야 tree 맨 위 파일이 열린다
  function displayOrder(list: readonly ChangeFile[]): ChangeFile[] {
    const grouped = groupFiles(list)
    if (filesMode() === "flat") return grouped.flatMap((g) => g.files)
    return grouped.flatMap((g) => {
      const byId = new Map(g.files.map((f) => [f.id, f]))
      return visibleOrder(buildTree(g.files), collapsed().get(g.group) ?? new Set<string>())
        .map((id) => byId.get(id))
        .filter((f): f is ChangeFile => f !== undefined)
    })
  }
  const ordered = createMemo(() => displayOrder(files()))

  const rows = createMemo((): readonly DiffRow[] => {
    const p = patch()
    if (!p || p.fileId !== selectedId()) return []
    return expandRows(p.rows, expand(), full())
  })
  const matches = createMemo(() => findMatches(rows(), query()))
  const selected = createMemo(() => selectedIds(sel(), rows()))

  // 현재 파일에 달린 queue 항목 (index 는 전체 queue 기준)
  const inlineComments = createMemo((): readonly InlineComment[] => {
    const f = current()
    if (!f) return []
    return props.queue
      .map((c, i) => ({ comment: c, index: i }))
      .filter(({ comment: c }) => c.path === f.path && c.group === f.group)
  })

  // composer anchor rowId: 편집 중이면 해당 comment 의 anchor, 아니면 sel 의 마지막 행
  const composerAnchorRowId_m = createMemo((): string | "file" | null => {
    const c = comment()
    if (!c) return null
    if (c.file) return "file"
    const qi = editingQueueIndex()
    if (qi !== null) {
      const qc = props.queue[qi]
      if (!qc) return null
      if (qc.side === "file") return "file"
      return commentAnchorRowId(qc, rows()) ?? null
    }
    const s = sel()
    if (!s) return null
    return selectionLastRowId(s, rows()) ?? null
  })

  const composerLabel = createMemo((): string => {
    const f = current()
    const c = comment()
    if (!f) return ""
    if (c?.file) return `${f.path} (whole file)`
    const s = sel()
    if (!s) return f.path
    const nums = rows()
      .filter((r) => selected().has(r.id))
      .map((r) => r.newLine ?? r.oldLine)
      .filter((n): n is number => n !== null)
    if (nums.length === 0) return f.path
    const lo = Math.min(...nums)
    const hi = Math.max(...nums)
    return lo === hi ? `L${lo}` : `L${lo}–${hi}`
  })

  // ── 데이터 ─────────────────────────────────────────────────────────────────

  async function loadSnapshot() {
    const result = await runFetch(fetchChanges(props.root, props.target))
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    const prev = current()
    setSnap(result.data)
    // Solid 2 의 setter 는 flush 전까지 memo 에 반영되지 않으므로 받은 데이터로 바로 순서를 만든다
    const list = displayOrder(result.data.files)
    // group 이동(stage 후 등)에도 path 로 따라간다.
    // initialFileId 는 prev 가 전혀 없을 때만 쓴다 — ID 매칭 실패 시 경로로도 시도한다 (URL 복원)
    const keep =
      list.find((f) => f.id === prev?.id) ??
      list.find((f) => f.path === prev?.path) ??
      list.find((f) => !!props.initialFileId && f.id === props.initialFileId) ??
      list.find((f) => !!props.initialFileId && f.path === props.initialFileId) ??
      list[0]
    setSelectedId(keep?.id ?? null)
  }

  async function loadPatch(file: ChangeFile, reset: boolean) {
    if (reset) {
      setFull(null)
      setExpand(new Map())
      setSel(null)
      setMatchIdx(-1)
    }
    if (file.binary && file.image) {
      setPatch({ fileId: file.id, patch: "", truncated: false, rows: [] })
      return
    }
    const result = await runFetch(fetchDiff(props.root, props.target, file, 3))
    if (selectedId() !== file.id) return
    if (!result.ok) {
      setError(result.error)
      return
    }
    setPatch({
      fileId: file.id,
      patch: result.data.patch,
      truncated: result.data.truncated,
      rows: parseDiff(result.data.patch),
    })
    // 이미 펼친 상태로 refresh 되면 전체 diff 도 새로 받아야 숨은 줄이 최신이다
    if (!reset && full()) await loadFull(file)
  }

  async function loadFull(file: ChangeFile) {
    const result = await runFetch(fetchDiff(props.root, props.target, file, WHOLE_FILE))
    if (selectedId() !== file.id || !result.ok) return
    setFull(contextByOldLine(parseDiff(result.data.patch, Number.POSITIVE_INFINITY)))
  }

  // 대상이 바뀌면 처음부터, 같은 working 대상에서 tick 이 오르면 다시 읽기
  createEffect(
    () => [props.target, props.refreshTick] as const,
    ([, tick], prev) => {
      if (prev && prev[0] === props.target && props.target.kind !== "working") return
      if (!prev || prev[0] !== props.target) {
        setSnap(null)
        setPatch(null)
      }
      void tick
      void loadSnapshot()
    },
  )

  let lastFile: string | null = null
  createEffect(
    () => [current(), snap()] as const,
    ([file]) => {
      if (!file) {
        setPatch(null)
        lastFile = null
        return
      }
      const reset = lastFile !== file.id
      lastFile = file.id
      void loadPatch(file, reset)
    },
  )

  // ── 조작 ───────────────────────────────────────────────────────────────────

  async function runOp(label: string, run: () => Effect.Effect<unknown, ApiError>) {
    setBusy(true)
    const result = await runFetch(run())
    setBusy(false)
    if (!result.ok) {
      setError(`${label}: ${result.error}`)
      return false
    }
    await loadSnapshot()
    return true
  }

  const stage = (f: ChangeFile) => runOp("Stage", () => stagePaths(props.root, pathsOf(f)))
  const unstage = (f: ChangeFile) => runOp("Unstage", () => unstagePaths(props.root, pathsOf(f)))
  function askDiscard(f: ChangeFile) {
    setConfirm({
      title: `Discard ${f.path}?`,
      body:
        f.group === "untracked"
          ? "이 untracked 파일을 삭제합니다. 되돌릴 수 없습니다."
          : f.group === "staged"
            ? "index 와 작업 트리의 변경을 모두 HEAD 로 되돌립니다. 이 파일의 unstaged 수정도 함께 사라집니다. 되돌릴 수 없습니다."
            : "작업 트리의 변경을 버립니다. 되돌릴 수 없습니다.",
      run: async () => {
        await runOp("Discard", () =>
          discardFiles(props.root, [
            {
              path: f.path,
              ...(f.oldPath ? { oldPath: f.oldPath } : {}),
              group: f.group,
              status: f.status,
            },
          ]),
        )
      },
    })
  }

  const hunkActions = (hunk: string): readonly HunkAction[] => {
    const f = current()
    const p = patch()
    if (!f || !p || !isWorking() || !hunk) return []
    if (f.group === "unstaged") {
      return [
        {
          label: "Stage hunk",
          run: () =>
            void runOp("Stage hunk", () => applyPatch(props.root, hunkPatch(p.patch, hunk), false)),
        },
      ]
    }
    if (f.group === "staged") {
      return [
        {
          label: "Unstage hunk",
          run: () =>
            void runOp("Unstage hunk", () =>
              applyPatch(props.root, hunkPatch(p.patch, hunk), true),
            ),
        },
      ]
    }
    return []
  }

  const stagedCount = () => files().filter((f) => f.group === "staged").length

  async function doCommit() {
    if (!props.commitMsg().trim() || stagedCount() === 0) return
    if (await runOp("Commit", () => commitIndex(props.root, props.commitMsg()))) {
      props.onCommitMsgChange("")
      props.toast("Committed")
    }
  }

  // ── 확장·검색·선택 ───────────────────────────────────────────────────────────

  function onExpand(rowId: string) {
    const f = current()
    if (!f) return
    const [, dir, ...rest] = rowId.split(":")
    const hunk = rest.join(":")
    const prev = expand().get(hunk) ?? { up: 0, down: 0 }
    const next = new Map(expand())
    next.set(
      hunk,
      dir === "up"
        ? { ...prev, up: prev.up + EXPAND_STEP }
        : { ...prev, down: prev.down + EXPAND_STEP },
    )
    setExpand(next)
    if (!full()) void loadFull(f)
  }

  function step(dir: 1 | -1) {
    const list = matches()
    const idx = stepMatch(list.length, matchIdx(), dir)
    setMatchIdx(idx)
    const m = list[idx]
    if (m) setReveal({ rowId: m.rowId, n: Date.now() })
  }

  function onLineClick(rowId: string, shift: boolean) {
    const current = sel()
    if (shift) setSel(selectRange(current, rows(), rowId))
    else
      setSel(
        current?.anchor === rowId && current.focus === rowId
          ? null
          : selectRange(null, rows(), rowId),
      )
  }

  function openComment(file: boolean) {
    if (!file && !sel()) return
    setEditingQueueIndex(null)
    setComment({ file })
    queueMicrotask(() => commentInput?.focus())
  }

  function onPlusClick(rowId: string, shift: boolean) {
    // 선택 업데이트 후 composer 열기 — 단, sel() 는 setter 직후에는 아직 flush 되지 않으므로
    // selectRange 를 직접 호출해서 newSel 을 계산한다
    const newSel = shift ? selectRange(sel(), rows(), rowId) : selectRange(null, rows(), rowId)
    setSel(newSel)
    if (newSel) {
      setEditingQueueIndex(null)
      setComment({ file: false })
      queueMicrotask(() => commentInput?.focus())
    }
  }

  function onEditComment(index: number) {
    const qc = props.queue[index]
    if (!qc) return
    setEditingQueueIndex(index)
    setCommentText(qc.text)
    setComment({ file: qc.side === "file" })
    queueMicrotask(() => commentInput?.focus())
  }

  function onDeleteComment(index: number) {
    props.setQueue(props.queue.filter((_, i) => i !== index))
  }

  function addComment() {
    const f = current()
    const c = comment()
    if (!f || !c) return
    const ref = { path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}), group: f.group }
    try {
      const s = sel()
      const made =
        c.file || !s
          ? makeFileComment(ref, commentText())
          : makeComment(ref, rows(), s, commentText())
      const qi = editingQueueIndex()
      if (qi !== null) {
        // 편집: 기존 항목 교체 (위치 유지)
        const next = [...props.queue]
        next[qi] = made
        props.setQueue(next)
      } else {
        props.setQueue([...props.queue, made])
      }
      setComment(null)
      setCommentText("")
      setEditingQueueIndex(null)
      setSel(null)
      pane.focus()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  // 선택한 줄(없으면 첫 변경 줄)에서 작업 트리의 파일을 연다. commit diff 의 줄 번호는 지금 파일과
  // 어긋날 수 있지만, 파일을 바로 여는 쪽이 더 쓸모 있다
  function openFile() {
    const f = current()
    if (!f) return
    if (f.status === "D") {
      props.toast("삭제된 파일은 열 수 없습니다")
      return
    }
    const s = sel()
    const lastId = s ? selectionLastRowId(s, rows()) : null
    const row =
      rows().find((r) => r.id === lastId) ??
      rows().find((r) => r.kind === "add") ??
      rows().find((r) => r.newLine !== null)
    const line = row?.newLine ?? row?.oldLine ?? 1
    void runFetch(openInEditor(props.root, f.path, line)).then((r) =>
      r.ok ? props.toast(`${f.path}:${line} 열기`) : setError(r.error),
    )
  }

  async function refreshTargets() {
    const result = await runFetch(fetchReviewTargets())
    if (result.ok) setTargets(result.data)
    else setError(result.error)
  }
  void refreshTargets()

  async function send() {
    if (props.queue.length === 0) return
    const message = reviewMessage(props.queue, repoName(), snap()?.title ?? "")
    setBusy(true)
    const result = await runFetch(sendReview(targetId(), message))
    setBusy(false)
    if (!result.ok) {
      setError(`Send: ${result.error}`)
      return
    }
    props.setQueue([])
    props.toast(`Review sent → ${targets().find((t) => t.id === targetId())?.label ?? targetId()}`)
  }

  const targetGroups = createMemo(() => {
    const map = new Map<string, ReviewTargetEncoded[]>()
    for (const t of targets()) {
      const g = t.group ?? "Other"
      map.set(g, [...(map.get(g) ?? []), t])
    }
    return [...map.entries()]
  })

  // ── 키보드 ─────────────────────────────────────────────────────────────────

  function moveFile(dir: 1 | -1) {
    const list = ordered()
    const idx = list.findIndex((f) => f.id === selectedId())
    const next = list[Math.max(0, Math.min(list.length - 1, idx + dir))]
    if (next) setSelectedId(next.id)
  }

  // DiffView 가 알려 주는 뷰포트 맨 위 행 — 줄 바꿈·블록으로 행 높이가 제각각이라 scrollTop 으로는 셀 수 없다
  let topRowId: string | null = null

  function moveHunk(dir: 1 | -1) {
    const list = rows()
    const top = Math.max(
      0,
      list.findIndex((r) => r.id === topRowId),
    )
    const hunks = list.flatMap((r, i) => (r.kind === "hunk" ? [i] : []))
    const target = dir > 0 ? hunks.find((i) => i > top) : hunks.findLast((i) => i < top)
    const row = target === undefined ? undefined : list[target]
    if (row) setReveal({ rowId: row.id, n: Date.now() })
  }
  // ── dispatch hub 핸들러 등록 ────────────────────────────────────────────────
  // ChangesView 가 마운트된 동안 diff 스코프 액션을 처리한다. LIFO 순서로 앱 핸들러보다 먼저 실행된다.
  const hub = useDispatch()
  createEffect(
    () => null,
    () => {
      const unregister = hub.register((action: Action): boolean => {
        switch (action.type) {
          case "stepFile":
            moveFile(action.delta)
            return true
          case "stepHunk":
            moveHunk(action.delta)
            return true
          case "openDiffSearch":
            setSearchOpen(true)
            queueMicrotask(() => searchInput?.focus())
            return true
          case "stepDiffMatch":
            step(action.delta)
            return true
          case "toggleDiffMode": {
            if (splitBlocked()) {
              props.toast(
                `Split 은 ${SPLIT_MIN_WIDTH}px 이상에서 쓸 수 있다 (지금 ${Math.round(cvWidth())}px)`,
              )
              return true
            }
            const next = mode() === "unified" ? "split" : "unified"
            setMode(next)
            localStorage.setItem(MODE_KEY, next)
            return true
          }
          case "toggleWrap": {
            const next = !wrapLines()
            setWrapLines(next)
            localStorage.setItem(WRAP_KEY, next ? "on" : "off")
            setMobileMenuOpen(false)
            return true
          }
          case "toggleExpand":
            props.onToggleExpand?.()
            return true
          case "openEditorFile":
            openFile()
            setMobileMenuOpen(false)
            return true
          case "commentLine":
            openComment(false)
            return true
          case "commentFile":
            openComment(true)
            setMobileMenuOpen(false)
            return true
          case "lineAction": {
            // 롱프레스 gutter 셀의 파일·줄 번호로 해당 diff row 를 찾아 comment 열기
            // 롱프레스 도중 파일이 바뀌었으면 이전 파일의 액션이므로 무시한다
            if (action.file !== current()?.path) return true
            const r = rows().find(
              (row) =>
                (action.side === "old" && row.oldLine === action.line) ||
                (action.side === "new" && row.newLine === action.line),
            )
            if (r) onPlusClick(r.id, false)
            return true
          }
          case "stage": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) void stage(f)
            return true
          }
          case "unstage": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) void unstage(f)
            return true
          }
          case "discard": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) askDiscard(f)
            return true
          }
          case "openFile":
            // 파일 목록 행 클릭 — 파일 선택 + bottom sheet 닫기
            setSelectedId(action.file)
            setFilesSheetOpen(false)
            return true
          case "copy":
            void navigator.clipboard
              .writeText(action.text)
              .then(() => props.toast(`복사됨: ${action.label ?? action.text.slice(0, 50)}`))
            return true
          case "back":
            // 최상위 overlay(Settings·picker)가 열린 동안은 소비하지 않는다 — 앱 핸들러가 먼저 닫는다
            if (props.isOverlayOpen?.()) return false
            // 모바일 sheet 가 열려 있으면 먼저 닫는다
            if (filesSheetOpen()) {
              setFilesSheetOpen(false)
              return true
            }
            if (reviewSheetOpen()) {
              setReviewSheetOpen(false)
              return true
            }
            // diff 내 검색이나 선택 상태를 먼저 비운다. 없으면 앱 핸들러로 위임한다.
            if (query()) {
              setQuery("")
              setSearchOpen(false)
              return true
            }
            if (sel()) {
              setSel(null)
              return true
            }
            return false
          // files/review 시트는 ChangesView 로컬 상태 — 여기서 처리
          case "openSheet":
            if (action.sheet === "files") {
              setFilesSheetOpen(true)
              return true
            }
            if (action.sheet === "review") {
              setReviewSheetOpen(true)
              return true
            }
            // branches/settings 는 앱 핸들러로 위임
            return false
          // 아래 타입은 앱 핸들러가 처리한다 — false 로 위임
          case "openCommit":
          case "openSelected":
          case "moveCursor":
          case "openSearch":
          case "stepSearchMatch":
          case "cycleAppearance":
          case "focusToggle":
          case "cursorFirst":
          case "cursorLast":
          case "copySearchMatch":
            return false
        }
      })
      onCleanup(unregister)
    },
  )

  function onSearchKey(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === "Enter") {
      e.preventDefault()
      setQuery(e.currentTarget instanceof HTMLInputElement ? e.currentTarget.value : query())
      setMatchIdx(-1)
      step(e.shiftKey ? -1 : 1)
    } else if (e.key === "Escape") {
      e.preventDefault()
      setSearchOpen(false)
      pane.focus()
    }
  }

  const short = (sha: string | null) => sha?.slice(0, 7) ?? ""

  // ── 화면 ───────────────────────────────────────────────────────────────────

  return (
    <div
      class="cv"
      tabindex={0}
      ref={(el) => {
        pane = el
        // CLI 로 열렸거나 graph 에서 Enter 로 열었을 때 바로 키 입력을 받는다
        queueMicrotask(() => el.focus())
      }}
    >
      <div class={`cv-side${sideCollapsed() ? " cv-side-collapsed" : ""}`}>
        {/* 좁은 뷰에서만 표시되는 사이드바 접기 토글 (CSS display:none → flex) */}
        <div class="cv-side-toggle-bar">
          <span>Files</span>
          <button
            type="button"
            class="btn btn-quiet"
            aria-expanded={sideCollapsed() ? "false" : "true"}
            aria-label={sideCollapsed() ? "Show file list" : "Hide file list"}
            onClick={() => setSideCollapsed(!sideCollapsed())}
          >
            {sideCollapsed() ? "▶" : "▼"}
          </button>
        </div>
        <Show when={isWorking()}>
          <div class="cv-commit">
            <textarea
              class="field"
              placeholder={`Commit message (${stagedCount()} staged) — ⌘/Ctrl+Enter`}
              value={props.commitMsg()}
              onInput={(e) => props.onCommitMsgChange(e.currentTarget.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) {
                  e.preventDefault()
                  void doCommit()
                }
              }}
            />
            <button
              type="button"
              class="btn"
              disabled={busy() || stagedCount() === 0 || !props.commitMsg().trim()}
              onClick={() => void doCommit()}
            >
              Commit {stagedCount()} file{stagedCount() === 1 ? "" : "s"}
            </button>
          </div>
        </Show>
        <FileList
          groups={groups()}
          loaded={snap() !== null}
          selectedId={selectedId()}
          mode={filesMode()}
          collapsed={collapsed()}
          isWorking={isWorking()}
          busy={busy()}
          onModeChange={setFilesMode}
          onToggleDir={(groupKey, dirId) => {
            const prev = collapsed().get(groupKey) ?? new Set<string>()
            const next = new Set(prev)
            if (next.has(dirId)) next.delete(dirId)
            else next.add(dirId)
            const map = new Map(collapsed())
            map.set(groupKey, next)
            setCollapsed(map)
          }}
        />
        <div class="cv-review">
          <div class="cv-group">
            Review <span class="num">{props.queue.length}</span>
          </div>
          <div class="items">
            <For each={props.queue}>
              {(c, i) => (
                <div class="item">
                  <div class="loc">
                    <span>
                      {c.side === "file"
                        ? `${c.path} (file)`
                        : `${c.path}:${c.fromLine}-${c.toLine}`}
                    </span>
                    <button
                      type="button"
                      class="btn btn-quiet"
                      aria-label="Remove comment"
                      onClick={() => props.setQueue(props.queue.filter((_, j) => j !== i()))}
                    >
                      ×
                    </button>
                  </div>
                  <div class="txt">{c.text}</div>
                </div>
              )}
            </For>
          </div>
          <div class="send">
            <select
              class="field"
              value={targetId()}
              onFocus={() => void refreshTargets()}
              onChange={(e) => {
                setTargetId(e.currentTarget.value)
                localStorage.setItem(TARGET_KEY, e.currentTarget.value)
              }}
              aria-label="Review target"
            >
              <For each={targetGroups()}>
                {([group, list]) => (
                  <optgroup label={group}>
                    <For each={list}>
                      {(t) => (
                        <option value={t.id} selected={t.id === targetId()} title={t.detail}>
                          {t.label}
                        </option>
                      )}
                    </For>
                  </optgroup>
                )}
              </For>
            </select>
            <button
              type="button"
              class="btn btn-primary"
              disabled={busy() || props.queue.length === 0}
              onClick={() => void send()}
            >
              Send
            </button>
          </div>
        </div>
      </div>

      <div class="cv-main">
        <div class="cv-head">
          <span class="title">{snap()?.title ?? "…"}</span>
          <Show when={snap()?.base}>
            <span class="sub">
              {short(snap()?.base ?? null)}..{short(snap()?.head ?? null)}
            </span>
          </Show>
          <span class="grow" />
          <Show when={props.onBack}>
            <button
              type="button"
              class="btn"
              {...act({ type: "back" })}
              title="Esc — detail 로 돌아가기"
            >
              ← 세부 정보
            </button>
          </Show>
          <button
            type="button"
            class="btn"
            {...act({ type: "openEditorFile" })}
            disabled={!current()}
            title="o — 설정한 editor 로 작업 트리의 파일을 연다"
          >
            Open
          </button>
          <Show when={props.onToggleExpand}>
            <button
              type="button"
              class="btn"
              aria-pressed={props.expanded ? "true" : "false"}
              {...act({ type: "toggleExpand" })}
              title="z"
            >
              {props.expanded ? "Collapse" : "Expand"}
            </button>
          </Show>
          <button
            type="button"
            class="btn"
            aria-pressed={effectiveMode() === "split" ? "true" : "false"}
            disabled={splitBlocked()}
            title={splitBlocked() ? `Split 은 ${SPLIT_MIN_WIDTH}px 이상에서 쓸 수 있다` : "u"}
            {...act({ type: "toggleDiffMode" })}
          >
            {effectiveMode() === "unified" ? "Split" : "Unified"}
          </button>
          <button
            type="button"
            class="btn"
            aria-pressed={wrapLines() ? "true" : "false"}
            title="w — 긴 줄 줄 바꿈"
            {...act({ type: "toggleWrap" })}
          >
            Wrap
          </button>
          <button type="button" class="btn btn-quiet" aria-label="Close" {...act({ type: "back" })}>
            ✕
          </button>
        </div>
        <Show when={error()}>
          {(e) => (
            <div class="cv-error" onClick={() => setError(null)}>
              {e()}
            </div>
          )}
        </Show>
        <Show when={current()}>
          {(f) => (
            <div class="cv-path">
              <span class="grow">{f().oldPath ? `${f().oldPath} → ${f().path}` : f().path}</span>
              <span class="hint">
                <kbd>c</kbd> comment · <kbd>C</kbd> file · <kbd>o</kbd> open ·{" "}
                <Show when={props.onToggleExpand}>
                  <kbd>z</kbd> expand ·{" "}
                </Show>
                <kbd>/</kbd> search · <kbd>u</kbd> split · <kbd>w</kbd> wrap · <kbd>]</kbd>
                <kbd>[</kbd> hunk
              </span>
              <button type="button" class="btn" {...act({ type: "commentFile" })}>
                Comment file
              </button>
            </div>
          )}
        </Show>
        <Show when={searchOpen() || query()}>
          <div class="cv-search">
            <span>/</span>
            <input
              class="field"
              ref={(el) => {
                searchInput = el
              }}
              value={query()}
              onInput={(e) => {
                setQuery(e.currentTarget.value)
                setMatchIdx(-1)
              }}
              onKeyDown={onSearchKey}
              aria-label="Search diff"
            />
            <span class="hint">
              {matches().length === 0
                ? query()
                  ? "no matches"
                  : ""
                : `${matchIdx() + 1}/${matches().length}`}
            </span>
          </div>
        </Show>
        <Show when={patch()?.truncated}>
          <div class="cv-note">Diff truncated — showing the first part.</div>
        </Show>
        <Show
          when={current()?.image}
          fallback={
            <Show
              when={current()?.binary}
              fallback={
                <DiffView
                  rows={rows()}
                  mode={effectiveMode()}
                  wrap={wrapLines()}
                  onSelectRange={(anchor, focus) => setSel({ anchor, focus })}
                  selected={selected()}
                  matches={matches()}
                  currentMatch={matchIdx()}
                  hunkActions={hunkActions}
                  onLineClick={onLineClick}
                  onExpand={onExpand}
                  reveal={reveal()}
                  onTopRow={(id) => {
                    topRowId = id
                  }}
                  inlineComments={inlineComments()}
                  composerAnchor={composerAnchorRowId_m()}
                  composerLabel={composerLabel()}
                  composerText={commentText()}
                  onComposerInput={setCommentText}
                  onComposerSubmit={addComment}
                  onComposerCancel={() => {
                    setComment(null)
                    setCommentText("")
                    setEditingQueueIndex(null)
                    pane.focus()
                  }}
                  onEditComment={onEditComment}
                  onDeleteComment={onDeleteComment}
                  onPlusClick={onPlusClick}
                  onCommentPill={() => openComment(false)}
                  onClearSel={() => setSel(null)}
                  composerRef={(el) => {
                    commentInput = el
                  }}
                  sel={sel()}
                  currentFilePath={current()?.path ?? null}
                />
              }
            >
              <div class="cv-note">Binary file</div>
            </Show>
          }
        >
          <Show when={current()} keyed>
            {(f) => (
              <div class="cv-images">
                <Show when={f.status !== "A" && f.status !== "?"}>
                  <figure>
                    <figcaption class="del-n">Before</figcaption>
                    <img
                      alt={`before ${f.path}`}
                      src={blobUrl(props.root, props.target, f, "old")}
                    />
                  </figure>
                </Show>
                <Show when={f.status !== "D"}>
                  <figure>
                    <figcaption class="add-n">After</figcaption>
                    <img
                      alt={`after ${f.path}`}
                      src={blobUrl(props.root, props.target, f, "new")}
                    />
                  </figure>
                </Show>
              </div>
            )}
          </Show>
        </Show>
      </div>

      {/* 모바일 bottom bar — ≤640px 에서만 표시 (changes.css) */}
      <Show when={props.isNarrow}>
        {/* 가로 swipe 로 이전·다음 파일 — diff 본문은 손가락 가로 스크롤로 긴 줄을 읽어야 해서 bar 에 둔다 */}
        <div class="cv-bottom-bar" data-gesture="swipe-x">
          <div class="cv-bottom-bar-nav">
            <button
              type="button"
              class="btn btn-quiet"
              aria-label="이전 파일"
              disabled={ordered().findIndex((f) => f.id === selectedId()) <= 0}
              {...act({ type: "stepFile", delta: -1 })}
            >
              ‹
            </button>
            <span class="cv-bottom-bar-counter">
              {ordered().findIndex((f) => f.id === selectedId()) + 1}/{ordered().length}
            </span>
            <button
              type="button"
              class="btn btn-quiet"
              aria-label="다음 파일"
              disabled={ordered().findIndex((f) => f.id === selectedId()) >= ordered().length - 1}
              {...act({ type: "stepFile", delta: 1 })}
            >
              ›
            </button>
          </div>
          <span class="cv-bottom-bar-spacer" />
          <button
            type="button"
            class="btn btn-quiet"
            {...act({ type: "openSheet", sheet: "files" })}
            aria-label="파일 목록 열기"
          >
            Files
          </button>
          <div class="cv-review-badge">
            <button
              type="button"
              class="btn btn-quiet"
              {...act({ type: "openSheet", sheet: "review" })}
              aria-label="Review 열기"
            >
              Review
            </button>
            <Show when={props.queue.length > 0}>
              <span class="cv-review-badge-count">{props.queue.length}</span>
            </Show>
          </div>
          {/* ⋯ 메뉴 — narrow 에서 추가 동작(줄 바꿈, Open, Comment file) */}
          <div class="cv-mobile-menu-wrap">
            <button
              type="button"
              class="btn btn-quiet"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen())}
              aria-label="더 보기"
              aria-expanded={mobileMenuOpen() ? "true" : "false"}
            >
              ⋯
            </button>
            <Show when={mobileMenuOpen()}>
              <div class="cv-mobile-menu" onMouseLeave={() => setMobileMenuOpen(false)}>
                <button type="button" class="btn" {...act({ type: "toggleWrap" })}>
                  {wrapLines() ? "줄 바꿈 끄기" : "줄 바꿈 켜기"}
                </button>
                <button
                  type="button"
                  class="btn"
                  {...act({ type: "openEditorFile" })}
                  disabled={!current()}
                >
                  Open
                </button>
                <Show when={current()}>
                  <button type="button" class="btn" {...act({ type: "commentFile" })}>
                    Comment file
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      {/* 파일 목록 bottom sheet */}
      <Show when={filesSheetOpen()}>
        <div
          class="bottom-sheet-scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFilesSheetOpen(false)
          }}
        >
          <div class="bottom-sheet">
            <div class="bottom-sheet-handle" />
            <div class="bottom-sheet-header">
              <span class="bottom-sheet-title">Files</span>
              <button
                type="button"
                class="btn btn-quiet"
                aria-label="닫기"
                onClick={() => setFilesSheetOpen(false)}
              >
                ✕
              </button>
            </div>
            <div class="bottom-sheet-body">
              <FileList
                groups={groups()}
                loaded={snap() !== null}
                selectedId={selectedId()}
                mode={filesMode()}
                collapsed={collapsed()}
                isWorking={isWorking()}
                busy={busy()}
                onModeChange={setFilesMode}
                onToggleDir={(groupKey, dirId) => {
                  const prev = collapsed().get(groupKey) ?? new Set<string>()
                  const next = new Set(prev)
                  if (next.has(dirId)) next.delete(dirId)
                  else next.add(dirId)
                  const map = new Map(collapsed())
                  map.set(groupKey, next)
                  setCollapsed(map)
                }}
              />
            </div>
          </div>
        </div>
      </Show>

      {/* Review bottom sheet */}
      <Show when={reviewSheetOpen()}>
        <div
          class="bottom-sheet-scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReviewSheetOpen(false)
          }}
        >
          <div class="bottom-sheet">
            <div class="bottom-sheet-handle" />
            <div class="bottom-sheet-header">
              <span class="bottom-sheet-title">
                Review <span class="num">{props.queue.length}</span>
              </span>
              <button
                type="button"
                class="btn btn-quiet"
                aria-label="닫기"
                onClick={() => setReviewSheetOpen(false)}
              >
                ✕
              </button>
            </div>
            <div class="bottom-sheet-body">
              <div class="cv-review-sheet-inner">
                <For each={props.queue}>
                  {(c, i) => (
                    <div class="item">
                      <div class="loc">
                        <span>
                          {c.side === "file"
                            ? `${c.path} (file)`
                            : `${c.path}:${c.fromLine}-${c.toLine}`}
                        </span>
                        <button
                          type="button"
                          class="btn btn-quiet"
                          aria-label="Remove comment"
                          onClick={() => props.setQueue(props.queue.filter((_, j) => j !== i()))}
                        >
                          ×
                        </button>
                      </div>
                      <div class="txt">{c.text}</div>
                    </div>
                  )}
                </For>
                <div class="send">
                  <select
                    class="field"
                    value={targetId()}
                    onFocus={() => void refreshTargets()}
                    onChange={(e) => {
                      setTargetId(e.currentTarget.value)
                      localStorage.setItem(TARGET_KEY, e.currentTarget.value)
                    }}
                    aria-label="Review target"
                  >
                    <For each={targetGroups()}>
                      {([group, list]) => (
                        <optgroup label={group}>
                          <For each={list}>
                            {(t) => (
                              <option value={t.id} selected={t.id === targetId()} title={t.detail}>
                                {t.label}
                              </option>
                            )}
                          </For>
                        </optgroup>
                      )}
                    </For>
                  </select>
                  <button
                    type="button"
                    class="btn btn-primary"
                    disabled={busy() || props.queue.length === 0}
                    onClick={() => {
                      void send()
                      setReviewSheetOpen(false)
                    }}
                  >
                    Send
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Show>

      <Show when={confirm()}>
        {(c) => (
          <div class="cv-modal" role="dialog" aria-modal="true">
            <div class="box">
              <strong>{c().title}</strong>
              <span>{c().body}</span>
              <div class="row">
                <button type="button" class="btn" onClick={() => setConfirm(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  class="btn btn-danger-solid"
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onClick={() => {
                    const run = c().run
                    setConfirm(null)
                    void run()
                  }}
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}
