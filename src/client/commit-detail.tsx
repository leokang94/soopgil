// CommitDetailPanel — 커밋 메타데이터 + 파일 목록 패널 (pane detail 모드)
// TargetDetailPanel — 작업 트리·range 대상의 파일 목록 + 간략 헤더 (pane detail 모드)
import type { Effect } from "effect"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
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

  function onKeyDown(e: KeyboardEvent) {
    if (e.isComposing) return
    const tag = (e.target as HTMLElement).tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
    switch (e.key) {
      case "j":
      case "ArrowDown": {
        e.preventDefault()
        e.stopPropagation()
        const list = ordered()
        const idx = list.findIndex((f) => f.id === selectedId())
        const next = list[Math.max(0, Math.min(list.length - 1, idx + 1))]
        if (next) setSelectedId(next.id)
        break
      }
      case "k":
      case "ArrowUp": {
        e.preventDefault()
        e.stopPropagation()
        const list = ordered()
        const idx = list.findIndex((f) => f.id === selectedId())
        const next = list[Math.max(0, Math.min(list.length - 1, idx - 1))]
        if (next) setSelectedId(next.id)
        break
      }
      case "Enter":
        if (selectedId()) {
          e.preventDefault()
          e.stopPropagation()
          props.onSelectFile(selectedId()!)
        }
        break
      case "Escape":
        e.preventDefault()
        e.stopPropagation()
        props.onClose()
        break
    }
  }

  async function copyText(text: string, label: string) {
    await navigator.clipboard.writeText(text)
    props.toast(`복사됨: ${label}`)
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
      class="cd"
      tabindex={0}
      ref={(el) => {
        panelEl = el
      }}
      onKeyDown={onKeyDown}
    >
      <Show when={err()}>
        <div class="cd-err">{err()}</div>
      </Show>
      <Show when={detail()} fallback={<div class="cd-loading">Loading…</div>}>
        {(det) => (
          <>
            {/* 헤더: 커밋 아이콘 · short SHA · 복사 · 닫기 */}
            <div class="cd-header">
              <span class="cd-icon" aria-hidden="true">
                ◈
              </span>
              <span class="cd-sha-short">{det().shortHash}</span>
              <button
                type="button"
                class="btn btn-quiet"
                title="SHA 복사"
                onClick={() => void copyText(det().hash, det().shortHash)}
              >
                <IconCopy />
              </button>
              <span class="cd-grow" />
              <button type="button" class="btn btn-quiet" aria-label="닫기" onClick={props.onClose}>
                ✕
              </button>
            </div>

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
                onClick={() => void copyText(det().hash, det().hash.slice(0, 8))}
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
                onSelect={(id) => {
                  setSelectedId(id)
                  props.onSelectFile(id)
                }}
                onStage={() => {}}
                onUnstage={() => {}}
                onDiscard={() => {}}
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

  function onKeyDown(e: KeyboardEvent) {
    if (e.isComposing) return
    const tag = (e.target as HTMLElement).tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
    switch (e.key) {
      case "j":
      case "ArrowDown": {
        e.preventDefault()
        e.stopPropagation()
        const list = ordered()
        const idx = list.findIndex((f) => f.id === selectedId())
        const next = list[Math.max(0, Math.min(list.length - 1, idx + 1))]
        if (next) setSelectedId(next.id)
        break
      }
      case "k":
      case "ArrowUp": {
        e.preventDefault()
        e.stopPropagation()
        const list = ordered()
        const idx = list.findIndex((f) => f.id === selectedId())
        const next = list[Math.max(0, Math.min(list.length - 1, idx - 1))]
        if (next) setSelectedId(next.id)
        break
      }
      case "Enter":
        if (selectedId()) {
          e.preventDefault()
          e.stopPropagation()
          props.onSelectFile(selectedId()!)
        }
        break
      case "Escape":
        e.preventDefault()
        e.stopPropagation()
        props.onClose()
        break
    }
  }

  // rename 은 old·new 두 경로를 함께 stage/unstage 해야 index 에서 짝이 맞는다
  function pathsOf(f: ChangeFile): string[] {
    return f.oldPath ? [f.oldPath, f.path] : [f.path]
  }

  async function act(run: () => Effect.Effect<unknown, ApiError>): Promise<boolean> {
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
    if (!(await act(() => commitIndex(props.root, props.commitMsg())))) return
    props.onCommitMsgChange("")
    props.toast("Committed")
  }

  function askDiscard(f: ChangeFile) {
    const msg =
      f.group === "untracked"
        ? `'${f.path}' 삭제하시겠습니까? 되돌릴 수 없습니다.`
        : `'${f.path}' 변경을 버리시겠습니까? 되돌릴 수 없습니다.`
    if (!window.confirm(msg)) return
    void act(() =>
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
      onKeyDown={onKeyDown}
    >
      {/* 헤더 */}
      <div class="td-header">
        <span class="td-header-title">
          {props.target.kind === "working"
            ? "작업 트리"
            : snapBase()
              ? `${snapBase()?.slice(0, 7)}..${snapHead()?.slice(0, 7)}`
              : (snapTitle() ?? "…")}
        </span>
        <button type="button" class="btn btn-quiet" aria-label="닫기" onClick={props.onClose}>
          ✕
        </button>
      </div>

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
          onSelect={(id) => {
            setSelectedId(id)
            props.onSelectFile(id)
          }}
          onStage={(f) => void act(() => stagePaths(props.root, pathsOf(f)))}
          onUnstage={(f) => void act(() => unstagePaths(props.root, pathsOf(f)))}
          onDiscard={askDiscard}
          onModeChange={setFilesMode}
          onToggleDir={toggleDir}
        />
      </div>
    </div>
  )
}
