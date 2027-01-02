// 파일 목록 사이드바 — Flat·Tree 두 가지 모드를 지원한다.
// collapsed/mode 상태는 부모(ChangesView)가 들고 있어야 ordered 계산과 동기화된다.
// 파일 선택·stage/unstage/discard 는 data-act 로 선언하고 dispatch hub 가 처리한다.
// Tree/Flat 모드 전환과 디렉터리 접기는 로컬 UI 상태 변경이므로 콜백으로 유지한다.
import { For, Show } from "solid-js"
import type { ChangeFile } from "../../shared/changes.ts"
import type { TreeNode } from "../../shared/filetree.ts"
import { buildTree } from "../../shared/filetree.ts"
import { act } from "../input/actions.ts"
import "./files.css"

export type FilesMode = "tree" | "flat"

export interface FileGroup {
  readonly group: string
  readonly label: string
  readonly files: readonly ChangeFile[]
}

export interface FileListProps {
  readonly groups: readonly FileGroup[]
  // snap 로드 완료 여부 — false 면 "No changes" 를 보이지 않는다
  readonly loaded: boolean
  readonly selectedId: string | null
  readonly mode: FilesMode
  // 그룹별 collapsed dir ID 집합 — key 는 group string
  readonly collapsed: ReadonlyMap<string, ReadonlySet<string>>
  readonly isWorking: boolean
  readonly busy: boolean
  // 로컬 UI 상태 변경만 콜백으로 남긴다 — 파일 선택·stage/unstage/discard 는 data-act
  readonly onModeChange: (mode: FilesMode) => void
  readonly onToggleDir: (groupKey: string, dirId: string) => void
}

export function FileList(props: FileListProps) {
  // 파일 행 — Flat 모드와 Tree 파일 노드에서 공통으로 쓴다
  function fileRow(f: ChangeFile, indent = 0, name?: string, dir?: string) {
    const slash = f.path.lastIndexOf("/")
    // Tree 모드에서는 name·dir 를 호출자가 넘겨주고, Flat 모드에서는 경로를 직접 분리한다
    const dirPart = dir ?? (slash < 0 ? "" : f.path.slice(0, slash + 1))
    const basePart = name ?? (slash < 0 ? f.path : f.path.slice(slash + 1))
    return (
      <div
        class={["cv-file", { active: f.id === props.selectedId }]}
        style={indent > 0 ? { "--fl-indent": `${indent * 12}px` } : {}}
        {...act({ type: "openFile", file: f.id })}
        title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
      >
        <span class={`st st-${f.status}`}>{f.status}</span>
        <span class="name">
          {dirPart && (
            <span class="dir">
              <span class="dir-inner">{dirPart}</span>
            </span>
          )}
          <span class="base">{basePart}</span>
        </span>
        <span class="counts">
          <Show when={!f.binary} fallback={<span>bin</span>}>
            <span class="add-n">+{f.added}</span>
            <span class="del-n">−{f.deleted}</span>
          </Show>
        </span>
        <Show when={props.isWorking}>
          {/* stage/unstage/discard 버튼에 data-act 를 붙이면 actAncestor 가 버튼의 data-act 를
              가장 먼저 찾아 부모 행의 openFile 보다 우선한다 — stopPropagation 불필요 */}
          <span class="acts">
            <Show
              when={f.group === "unstaged" || f.group === "untracked" || f.group === "conflict"}
            >
              <button
                type="button"
                class="btn"
                disabled={props.busy}
                {...act({ type: "stage", path: f.path, group: f.group })}
              >
                Stage
              </button>
            </Show>
            <Show when={f.group === "staged"}>
              <button
                type="button"
                class="btn"
                disabled={props.busy}
                {...act({ type: "unstage", path: f.path, group: f.group })}
              >
                Unstage
              </button>
            </Show>
            <Show when={f.group !== "conflict"}>
              <button
                type="button"
                class="btn btn-danger"
                disabled={props.busy}
                {...act({ type: "discard", path: f.path, group: f.group })}
              >
                Discard
              </button>
            </Show>
          </span>
        </Show>
      </div>
    )
  }

  // 트리 노드를 재귀적으로 렌더 — collapsed 면 자식을 렌더하지 않는다
  function treeNodes(nodes: readonly TreeNode[], files: readonly ChangeFile[], groupKey: string) {
    return (
      <For each={nodes as TreeNode[]}>
        {(node) => {
          if (node.kind === "dir") {
            // open 은 세 곳(aria-expanded, chevron, Show)에서 쓰이므로 함수로 뽑는다
            const open = () => !(props.collapsed.get(groupKey)?.has(node.id) ?? false)
            return (
              <>
                <button
                  type="button"
                  class="fl-dir"
                  style={{ "--fl-indent": `${node.depth * 12}px` }}
                  onClick={() => props.onToggleDir(groupKey, node.id)}
                  aria-expanded={open() ? "true" : "false"}
                >
                  <span class="fl-chevron" aria-hidden="true">
                    {open() ? "▾" : "▸"}
                  </span>
                  <span class="fl-dirname">{node.name}</span>
                </button>
                <Show when={open()}>{treeNodes(node.children, files, groupKey)}</Show>
              </>
            )
          }
          const f = files.find((x) => x.id === node.id)
          // dir="" 로 명시해야 fileRow 가 경로 접두사를 표시하지 않는다 (부모 dir 행이 이미 표시함)
          return f ? fileRow(f, node.depth, node.name, "") : null
        }}
      </For>
    )
  }

  return (
    <div class="cv-files">
      <Show when={props.loaded && props.groups.length === 0}>
        <div class="cv-empty">No changes</div>
      </Show>
      <For each={props.groups}>
        {(g, i) => (
          <>
            {/* 토글은 첫 그룹 헤더에만 붙인다 — 모드는 모든 그룹에 공통 적용 */}
            <Show
              when={i() === 0}
              fallback={
                <div class="cv-group">
                  {g.label} <span class="num">{g.files.length}</span>
                </div>
              }
            >
              <div class="fl-group">
                <span class="fl-label">{g.label}</span>
                <span class="num">{g.files.length}</span>
                <span class="fl-spacer" />
                <div class="fl-toggle">
                  <button
                    type="button"
                    class="btn"
                    aria-pressed={props.mode === "tree" ? "true" : "false"}
                    onClick={() => props.onModeChange("tree")}
                  >
                    Tree
                  </button>
                  <button
                    type="button"
                    class="btn"
                    aria-pressed={props.mode === "flat" ? "true" : "false"}
                    onClick={() => props.onModeChange("flat")}
                  >
                    Flat
                  </button>
                </div>
              </div>
            </Show>
            <Show
              when={props.mode === "tree"}
              fallback={<For each={g.files}>{(f) => fileRow(f)}</For>}
            >
              {treeNodes(buildTree(g.files), g.files, g.group)}
            </Show>
          </>
        )}
      </For>
    </div>
  )
}
