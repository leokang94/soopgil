// CommitDetailPanel — 커밋 메타데이터 + 파일 목록 패널 (pane detail 모드)
// TargetDetailPanel — 작업 트리·range 대상의 파일 목록 + 간략 헤더 (pane detail 모드)
import type { Effect } from "effect"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { ChangeFile, ChangeGroup, ChangesTarget } from "../shared/changes.ts"
import { buildTree, visibleOrder } from "../shared/filetree.ts"
import type { CommitDetail } from "../shared/schemas.ts"
import {
  type ApiError,
  commitIndex,
  discardFiles,
  fetchChanges,
  fetchCommitDetail,
  runFetch,
  stagePaths,
  unstagePaths,
} from "./api.ts"
import { Avatar } from "./avatar.tsx"
import { type FileGroup, FileList, type FilesMode } from "./changes/file-list.tsx"
import { type Action, act } from "./input/actions.ts"
import { useDispatch } from "./input/dispatch.ts"
import { IconCopy, RefChips } from "./ref-chips.tsx"
import "./commit-detail.css"

// ── 날짜 포매터 ──────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function formatAbsolute(epochSec: number): string {
  const d = new Date(epochSec * 1000)
  const h = String(d.getHours()).padStart(2, "0")
  const m = String(d.getMinutes()).padStart(2, "0")
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${h}:${m}`
}

function formatRelative(epochSec: number): string {
  const diff = Math.floor(Date.now() / 1000) - epochSec
  if (diff < 60) return "방금 전"
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}일 전`
  if (diff < 86400 * 365) return `${Math.floor(diff / (86400 * 30))}달 전`
  return `${Math.floor(diff / (86400 * 365))}년 전`
}

// ── 파일 그룹 헬퍼 ───────────────────────────────────────────────────────────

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

function groupFiles(files: readonly ChangeFile[]): FileGroup[] {
  const map = new Map<ChangeGroup, ChangeFile[]>()
  for (const f of files) {
    const list = map.get(f.group) ?? []
    list.push(f)
    map.set(f.group, list)
  }
  return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({
    group: g,
    label: GROUP_LABEL[g],
    files: map.get(g) ?? [],
  }))
}

// 파일 표시 순서 — Tree 모드에서 접힌 디렉터리를 건너뛰고 그룹 경계를 넘어 이동한다
function displayOrder(
  gs: readonly FileGroup[],
  mode: FilesMode,
  collapsedMap: ReadonlyMap<string, ReadonlySet<string>>,
): ChangeFile[] {
  if (mode === "flat") return gs.flatMap((g) => g.files)
  return gs.flatMap((g) => {
    const byId = new Map(g.files.map((f) => [f.id, f]))
    return visibleOrder(buildTree(g.files), collapsedMap.get(g.group) ?? new Set<string>())
      .map((id) => byId.get(id))
      .filter((f): f is ChangeFile => f !== undefined)
  })
}

// ── CommitDetailPanel ─────────────────────────────────────────────────────────

export interface CommitDetailPanelProps {
  readonly root: string
  // changesTarget { kind: "commit", rev } 의 rev
  readonly rev: string
  readonly refreshTick: number
  readonly onClose: () => void
  // 파일 클릭 → diff 모드 전환
  readonly onSelectFile: (fileId: string) => void
  // 부모 chip 클릭 → graph 에서 해당 commit 선택
  readonly onSelectHash: (hash: string) => void
  readonly toast: (msg: string) => void
  // ≤640px 모바일 레이아웃 여부 — 모바일 top bar 렌더 여부를 결정한다
  readonly isNarrow: boolean
}

export function CommitDetailPanel(props: CommitDetailPanelProps) {
  let panelEl!: HTMLDivElement

  const [detail, setDetail] = createSignal<CommitDetail | null>(null)
  const [files, setFiles] = createSignal<readonly ChangeFile[]>([])
  const [err, setErr] = createSignal<string | null>(null)
  const [selectedId, setSelectedId] = createSignal<string | null>(null)
  const [filesMode, setFilesMode] = createSignal<FilesMode>("tree")
  const [collapsed, setCollapsed] = createSignal<ReadonlyMap<string, ReadonlySet<string>>>(
    new Map(),
  )

  const groups = createMemo<FileGroup[]>(() => groupFiles(files()))
  const ordered = createMemo(() => displayOrder(groups(), filesMode(), collapsed()))

  async function load() {
    setErr(null)
    const [detailRes, changesRes] = await Promise.all([
      runFetch(fetchCommitDetail(props.root, props.rev)),
      runFetch(fetchChanges(props.root, { kind: "commit", rev: props.rev })),
    ])
    if (!detailRes.ok) {
      setErr(detailRes.error)
      return
    }
    if (!changesRes.ok) {
      setErr(changesRes.error)
      return
    }
    setDetail(detailRes.data)
    setFiles(changesRes.data.files)
  }

  // rev 가 바뀌면 초기화, refreshTick 이 올라가면 조용히 갱신 — 하나의 effect 로 묶어 마운트 시 중복 load 를 막는다
  createEffect(
    () => ({ rev: props.rev, tick: props.refreshTick }),
    ({ rev }, prev) => {
      if (!prev || prev.rev !== rev) {
        setDetail(null)
        setFiles([])
        setSelectedId(null)
      }
      void load()
    },
  )

  // 패널이 마운트되면 포커스 — 키 이벤트를 받기 위해
  createEffect(
    () => null,
    () => queueMicrotask(() => panelEl?.focus()),
  )

  // 파일이 처음 로드되면 첫 항목을 자동 선택 — 그래프 Enter 진입 시 첫 파일이 강조된 채로 열린다
  createEffect(
    () => ordered(),
    (list) => {
      if (list.length > 0 && selectedId() === null) setSelectedId(list[0]!.id)
    },
  )

  // 선택 변경 시 해당 행을 화면 안으로 스크롤
  createEffect(
    () => selectedId(),
    () => {
      panelEl?.querySelector<HTMLElement>(".cv-file.active")?.scrollIntoView({ block: "nearest" })
    },
  )

  // 파일 목록 커서 이동과 파일 열기를 hub 핸들러로 처리한다.
  // moveCursor 는 포커스가 이 패널 안에 있을 때만 소비한다 — 그래프에 포커스가 있으면 앱 핸들러가 커서를 이동한다.
  // back(Esc)은 앱 핸들러가 pane 을 닫는다.
  const hub = useDispatch()
  createEffect(
    () => null,
    () => {
      const unregister = hub.register((action: Action): boolean => {
        switch (action.type) {
          case "moveCursor": {
            // 포커스가 패널 밖(그래프 등)에 있으면 앱 핸들러로 위임한다
            if (!panelEl.contains(document.activeElement)) return false
            const list = ordered()
            const idx = list.findIndex((f) => f.id === selectedId())
            const next = list[Math.max(0, Math.min(list.length - 1, idx + action.delta))]
            if (next) setSelectedId(next.id)
            return true
          }
          case "openSelected":
            // 포커스가 패널 밖에 있으면 앱 핸들러로 위임한다(그래프 포커스 시 Enter 가 커밋을 연다)
            if (!panelEl.contains(document.activeElement)) return false
            if (selectedId()) props.onSelectFile(selectedId()!)
            return true
          case "openFile":
            setSelectedId(action.file)
            props.onSelectFile(action.file)
            return true
          default:
            return false
        }
      })
      onCleanup(unregister)
    },
  )

  function toggleDir(groupKey: string, dirId: string) {
    const prev = collapsed().get(groupKey) ?? new Set<string>()
    const next = new Set(prev)
    if (next.has(dirId)) next.delete(dirId)
    else next.add(dirId)
    const map = new Map(collapsed())
    map.set(groupKey, next)
    setCollapsed(map)
  }

  return (
    <div
      class="cd"
      tabindex={0}
      ref={(el) => {
        panelEl = el
      }}
    >
      <Show when={err()}>
        <div class="cd-err">{err()}</div>
      </Show>
      <Show when={detail()} fallback={<div class="cd-loading">Loading…</div>}>
        {(det) => (
          <>
            {/* 헤더: 커밋 아이콘 · short SHA · 복사 · 닫기 — 모바일에서는 app-mobile-bar 가 대신한다 */}
            <Show when={!props.isNarrow}>
              <div class="cd-header">
                <span class="cd-icon" aria-hidden="true">
                  ◈
                </span>
                <span class="cd-sha-short">{det().shortHash}</span>
                <button
                  type="button"
                  class="btn btn-quiet"
                  title="SHA 복사"
                  {...act({ type: "copy", text: det().hash, label: det().shortHash })}
                >
                  <IconCopy />
                </button>
                <span class="cd-grow" />
                <button
                  type="button"
                  class="btn btn-quiet"
                  aria-label="닫기"
                  onClick={() => props.onClose()}
                >
                  ✕
                </button>
              </div>
            </Show>
            {/* 모바일: 위쪽 여백만 추가 (top bar 가 화면 위를 차지) */}
            <Show when={props.isNarrow}>
              <div class="cd-mobile-actions">
                <button
                  type="button"
                  class="btn btn-quiet"
                  title="SHA 복사"
                  {...act({ type: "copy", text: det().hash, label: det().shortHash })}
                >
                  <IconCopy /> {det().shortHash}
                </button>
              </div>
            </Show>

            {/* ref chip 줄 */}
            <RefChips class="cd-refs" refs={det().refs} color="var(--accent)" />

            {/* 커밋 제목 */}
            <div class="cd-subject">{det().subject}</div>

            {/* 작성자 */}
            <div class="cd-author">
              <Avatar url={det().authorAvatar} name={det().author} size={32} />
              <div class="cd-author-info">
                <span class="cd-author-name">{det().author}</span>
                <span class="cd-author-email">&lt;{det().authorEmail}&gt;</span>
                <span class="cd-date">
                  <span>{formatAbsolute(det().authorDate)}</span>
                  <span class="cd-date-rel">· {formatRelative(det().authorDate)}</span>
                </span>
              </div>
            </div>

            {/* 커미터가 작성자와 다를 때만 */}
            <Show
              when={det().committer !== det().author || det().committerEmail !== det().authorEmail}
            >
              <div class="cd-committer">
                <span class="muted">커밋한 사람</span>
                <span>{det().committer}</span>
                <span class="cd-date-rel">{formatRelative(det().commitDate)}</span>
              </div>
            </Show>

            {/* 전체 SHA */}
            <div class="cd-full-sha">
              <span class="cd-sha-long">{det().hash}</span>
              <button
                type="button"
                class="btn btn-quiet"
                title="전체 SHA 복사"
                {...act({ type: "copy", text: det().hash, label: det().hash.slice(0, 8) })}
              >
                <IconCopy />
              </button>
            </div>

            {/* 부모 커밋 chip */}
            <Show when={det().parents.length > 0}>
              <div class="cd-parents">
                <span class="muted">부모</span>
                <For each={det().parents}>
                  {(p) => (
                    <button
                      type="button"
                      class="chip chip-branch cd-parent-btn"
                      onClick={() => props.onSelectHash(p)}
                    >
                      → {p.slice(0, 7)}
                    </button>
                  )}
                </For>
              </div>
            </Show>

            {/* 커밋 본문 — 비어 있으면 숨긴다 */}
            <Show when={det().body.trim()}>
              <pre class="cd-body">{det().body.trim()}</pre>
            </Show>

            {/* 파일 목록 */}
            <div class="cd-files">
              <FileList
                groups={groups()}
                loaded={detail() !== null}
                selectedId={selectedId()}
                mode={filesMode()}
                collapsed={collapsed()}
                isWorking={false}
                busy={false}
                onModeChange={setFilesMode}
                onToggleDir={toggleDir}
              />
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

// staging 조작도 여기서 가능하다 — stage/unstage/discard. commit form 은 작업 트리 대상에만 표시한다.

export interface TargetDetailPanelProps {
  readonly root: string
  readonly target: ChangesTarget
  readonly refreshTick: number
  readonly onClose: () => void
  readonly onSelectFile: (fileId: string) => void
  readonly toast: (msg: string) => void
  // App 이 소유하는 작업 트리 commit 초안 — 모드 전환 후에도 유지된다
  readonly commitMsg: () => string
  readonly onCommitMsgChange: (msg: string) => void
  readonly isNarrow: boolean
}

export function TargetDetailPanel(props: TargetDetailPanelProps) {
  let panelEl!: HTMLDivElement

  const [snapTitle, setSnapTitle] = createSignal<string | null>(null)
  const [snapBase, setSnapBase] = createSignal<string | null>(null)
  const [snapHead, setSnapHead] = createSignal<string | null>(null)
  const [files, setFiles] = createSignal<readonly ChangeFile[]>([])
  const [err, setErr] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [selectedId, setSelectedId] = createSignal<string | null>(null)
  const [filesMode, setFilesMode] = createSignal<FilesMode>("tree")
  const [collapsed, setCollapsed] = createSignal<ReadonlyMap<string, ReadonlySet<string>>>(
    new Map(),
  )

  const groups = createMemo<FileGroup[]>(() => groupFiles(files()))
  const stagedCount = createMemo(() => files().filter((f) => f.group === "staged").length)
  const ordered = createMemo(() => displayOrder(groups(), filesMode(), collapsed()))

  async function load() {
    setErr(null)
    const result = await runFetch(fetchChanges(props.root, props.target))
    if (!result.ok) {
      setErr(result.error)
      return
    }
    const snap = result.data
    setSnapTitle(snap.title)
    setSnapBase(snap.base)
    setSnapHead(snap.head)
    setFiles(snap.files)
  }

  // 대상 변경 또는 작업 트리 refresh 마다 다시 읽는다
  createEffect(
    () => [props.target, props.refreshTick] as const,
    () => void load(),
  )

  createEffect(
    () => null,
    () => queueMicrotask(() => panelEl?.focus()),
  )

  // 파일이 처음 로드되면 첫 항목을 자동 선택 — 그래프 Enter 진입 시 첫 파일이 강조된 채로 열린다
  createEffect(
    () => ordered(),
    (list) => {
      if (list.length > 0 && selectedId() === null) setSelectedId(list[0]!.id)
    },
  )

  // 선택 변경 시 해당 행을 화면 안으로 스크롤
  createEffect(
    () => selectedId(),
    () => {
      panelEl?.querySelector<HTMLElement>(".cv-file.active")?.scrollIntoView({ block: "nearest" })
    },
  )

  // 파일 목록 커서 이동과 파일 열기를 hub 핸들러로 처리한다.
  // back(Esc), openSheet, cycleAppearance 등은 앱 핸들러가 처리한다.
  const hub = useDispatch()
  createEffect(
    () => null,
    () => {
      const unregister = hub.register((action: Action): boolean => {
        switch (action.type) {
          case "moveCursor": {
            // 포커스가 패널 밖(그래프 등)에 있으면 앱 핸들러로 위임한다
            if (!panelEl.contains(document.activeElement)) return false
            const list = ordered()
            const idx = list.findIndex((f) => f.id === selectedId())
            const next = list[Math.max(0, Math.min(list.length - 1, idx + action.delta))]
            if (next) setSelectedId(next.id)
            return true
          }
          case "openSelected":
            // 포커스가 패널 밖에 있으면 앱 핸들러로 위임한다(그래프 포커스 시 Enter 가 커밋을 연다)
            if (!panelEl.contains(document.activeElement)) return false
            if (selectedId()) props.onSelectFile(selectedId()!)
            return true
          case "openFile":
            setSelectedId(action.file)
            props.onSelectFile(action.file)
            return true
          case "stage": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) void runOp(() => stagePaths(props.root, pathsOf(f)))
            return true
          }
          case "unstage": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) void runOp(() => unstagePaths(props.root, pathsOf(f)))
            return true
          }
          case "discard": {
            const f = files().find((x) => x.path === action.path && x.group === action.group)
            if (f) askDiscard(f)
            return true
          }
          default:
            return false
        }
      })
      onCleanup(unregister)
    },
  )

  // rename 은 old·new 두 경로를 함께 stage/unstage 해야 index 에서 짝이 맞는다
  function pathsOf(f: ChangeFile): string[] {
    return f.oldPath ? [f.oldPath, f.path] : [f.path]
  }

  async function runOp(run: () => Effect.Effect<unknown, ApiError>): Promise<boolean> {
    setBusy(true)
    const result = await runFetch(run())
    setBusy(false)
    if (!result.ok) {
      setErr(result.error)
      return false
    }
    void load()
    return true
  }

  async function doCommit() {
    if (!props.commitMsg().trim() || stagedCount() === 0) return
    if (!(await runOp(() => commitIndex(props.root, props.commitMsg())))) return
    props.onCommitMsgChange("")
    props.toast("Committed")
  }

  function askDiscard(f: ChangeFile) {
    const msg =
      f.group === "untracked"
        ? `'${f.path}' 삭제하시겠습니까? 되돌릴 수 없습니다.`
        : `'${f.path}' 변경을 버리시겠습니까? 되돌릴 수 없습니다.`
    if (!window.confirm(msg)) return
    void runOp(() =>
      discardFiles(props.root, [
        {
          path: f.path,
          ...(f.oldPath ? { oldPath: f.oldPath } : {}),
          group: f.group,
          status: f.status,
        },
      ]),
    )
  }

  function toggleDir(groupKey: string, dirId: string) {
    const prev = collapsed().get(groupKey) ?? new Set<string>()
    const next = new Set(prev)
    if (next.has(dirId)) next.delete(dirId)
    else next.add(dirId)
    const map = new Map(collapsed())
    map.set(groupKey, next)
    setCollapsed(map)
  }

  return (
    <div
      class="td"
      tabindex={0}
      ref={(el) => {
        panelEl = el
      }}
    >
      {/* 헤더 — 모바일에서는 app-mobile-bar 가 대신하므로 숨긴다 */}
      <Show when={!props.isNarrow}>
        <div class="td-header">
          <span class="td-header-title">
            {props.target.kind === "working"
              ? "작업 트리"
              : snapBase()
                ? `${snapBase()?.slice(0, 7)}..${snapHead()?.slice(0, 7)}`
                : (snapTitle() ?? "…")}
          </span>
          <button
            type="button"
            class="btn btn-quiet"
            aria-label="닫기"
            onClick={() => props.onClose()}
          >
            ✕
          </button>
        </div>
      </Show>

      <Show when={err()}>
        <div class="td-err">{err()}</div>
      </Show>

      {/* 작업 트리: commit form */}
      <Show when={props.target.kind === "working"}>
        <div class="td-commit">
          <textarea
            class="field"
            placeholder={`Commit message (${stagedCount()}개 staged) — ⌘/Ctrl+Enter`}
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
            Commit {stagedCount()}개
          </button>
        </div>
      </Show>

      {/* 파일 목록 */}
      <div class="td-files">
        <FileList
          groups={groups()}
          loaded={snapTitle() !== null}
          selectedId={selectedId()}
          mode={filesMode()}
          collapsed={collapsed()}
          isWorking={props.target.kind === "working"}
          busy={busy()}
          onModeChange={setFilesMode}
          onToggleDir={toggleDir}
        />
      </div>
    </div>
  )
}
