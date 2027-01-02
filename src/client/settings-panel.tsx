// 설정 메뉴 — $XDG_CONFIG_HOME/soopgil/config.json 을 화면에서 고친다.
// 모르는 키는 server 가 보존하고, plugins 만 서버를 다시 띄워야 반영된다(나머지는 요청마다 다시 읽는다).

import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { DEFAULT_EDITOR, editorArgv } from "../shared/editor.ts"
import type { Editor, Settings } from "../shared/schemas.ts"
import { fetchSettings, runFetch, saveSettings } from "./api.ts"
import { appearance, applyAppearance, applyTheme, dropThemeOverride, theme } from "./theme-state.ts"
import "./settings-panel.css"

interface Preset {
  readonly id: string
  readonly label: string
  readonly hint: string
  readonly editor: Editor
}

const PRESETS: readonly Preset[] = [
  {
    id: "vscode",
    label: "VS Code",
    hint: "vscode:// 링크 — OpenInNvim.app 처럼 이 scheme 을 받는 handler 로도 간다",
    editor: DEFAULT_EDITOR,
  },
  {
    id: "cursor",
    label: "Cursor",
    hint: "cursor:// 링크",
    editor: "cursor://file/{path}:{line}:{col}",
  },
  { id: "zed", label: "Zed", hint: "zed:// 링크", editor: "zed://file/{path}:{line}:{col}" },
  {
    id: "code",
    label: "code CLI",
    hint: "PATH 의 code 명령",
    editor: ["code", "-g", "{path}:{line}:{col}"],
  },
]

const sameEditor = (a: Editor, b: Editor) => JSON.stringify(a) === JSON.stringify(b)

// 직접 입력: `://` 가 있으면 URL 템플릿, 아니면 공백으로 나눈 명령(따옴표 해석은 하지 않는다)
function parseCustom(text: string): Editor {
  const t = text.trim()
  return t.includes("://") ? t : t.split(/\s+/).filter(Boolean)
}
const showEditor = (e: Editor) => (typeof e === "string" ? e : e.join(" "))
const words = (text: string) => text.split(/[\s,]+/).filter(Boolean)

export interface SettingsPanelProps {
  readonly onClose: () => void
  readonly toast: (message: string) => void
}

export function SettingsPanel(props: SettingsPanelProps) {
  const [path, setPath] = createSignal("")
  const [loaded, setLoaded] = createSignal<Settings | null>(null)
  const [preset, setPreset] = createSignal("vscode")
  const [custom, setCustom] = createSignal("")
  // 화면의 한 줄 표시는 공백이 든 인자를 되살리지 못한다 — 손대지 않았으면 읽어 온 값을 그대로 저장한다
  const [customEdited, setCustomEdited] = createSignal(false)
  const [files, setFiles] = createSignal<Settings["files"]>("tree")
  // Theme·Appearance 는 지금 화면 값에서 시작해 바로 칠한다(미리보기). 저장하지 않고 닫히면 — ✕·바깥 클릭·
  // 패널 밖 Esc 어느 길이든 — 열 때의 값으로 되돌린다. 저장을 보냈으면 그 값이 config 와 화면에 남는다
  const initialTheme = theme()
  const initialAppearance = appearance()
  // 저장을 보낸 순간부터 미리보기는 확정이다 — 저장 중 닫혀도(App 의 Esc) 응답과 화면이 같은 값을 갖는다
  let committed = false
  onCleanup(() => {
    if (committed) return
    applyTheme(initialTheme)
    applyAppearance(initialAppearance)
  })
  // 저장 중에는 닫지 않는다 — 실패하면 패널에 에러를 보여 주고 미리보기를 계속 고칠 수 있어야 한다
  const cancel = () => {
    if (!saving()) props.onClose()
  }
  const [opener, setOpener] = createSignal("")
  const [plugins, setPlugins] = createSignal("")
  const [error, setError] = createSignal<string | null>(null)
  const [saving, setSaving] = createSignal(false)

  void runFetch(fetchSettings()).then((r) => {
    if (!r.ok) {
      setError(r.error)
      return
    }
    const s = r.data.settings
    setPath(r.data.path)
    setLoaded(s)
    const match = PRESETS.find((p) => sameEditor(p.editor, s.editor))
    setPreset(match?.id ?? "custom")
    setCustom(showEditor(s.editor))
    setFiles(s.files)
    setOpener(s.open.join(" "))
    setPlugins(s.plugins.join(", "))
  })

  const editor = createMemo((): Editor => {
    const p = PRESETS.find((x) => x.id === preset())
    if (p) return p.editor
    const before = loaded()
    return customEdited() || !before ? parseCustom(custom()) : before.editor
  })
  const preview = () =>
    editorArgv(editor(), words(opener()), { path: "/repo/src/app.ts", line: 12, col: 1 }).join(" ")

  async function save() {
    const before = loaded()
    if (!before) return
    const next: Settings = {
      editor: editor(),
      files: files(),
      open: words(opener()),
      plugins: words(plugins()),
      theme: theme(),
      appearance: appearance(),
    }
    setSaving(true)
    committed = true
    const r = await runFetch(saveSettings(next))
    setSaving(false)
    if (!r.ok) {
      committed = false
      setError(r.error)
      return
    }
    dropThemeOverride(["theme", "appearance"])
    const pluginsChanged = before.plugins.join(",") !== next.plugins.join(",")
    props.toast(
      pluginsChanged
        ? "설정을 저장했습니다 — plugins 는 다음 soopgil 서버 시작 때 반영됩니다"
        : "설정을 저장했습니다",
    )
    props.onClose()
  }

  function onKeyDown(e: KeyboardEvent) {
    // 그래프·changes 키가 이 패널 입력에 반응하지 않게 막는다
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === "Escape") {
      e.preventDefault()
      cancel()
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void save()
    }
  }

  return (
    <dialog
      open
      class="settings-scrim"
      aria-label="Settings"
      onClick={(e) => e.target === e.currentTarget && cancel()}
      onKeyDown={onKeyDown}
    >
      <div class="settings-panel elevated pop-in">
        <div class="settings-header">
          <span class="settings-title">Settings</span>
          <button type="button" class="btn btn-quiet" aria-label="Close settings" onClick={cancel}>
            ✕
          </button>
        </div>
        <Show when={path()}>
          <div class="settings-path mono" title="이 파일을 직접 고쳐도 된다">
            {path()}
          </div>
        </Show>
        <Show when={error()}>{(e) => <div class="settings-error">{e()}</div>}</Show>

        <fieldset class="settings-section">
          <legend>Open in editor</legend>
          <For each={PRESETS}>
            {(p) => (
              <label class="settings-option">
                <input
                  type="radio"
                  name="editor"
                  checked={preset() === p.id}
                  onChange={() => setPreset(p.id)}
                />
                <span>{p.label}</span>
                <span class="settings-hint">{p.hint}</span>
              </label>
            )}
          </For>
          <label class="settings-option">
            <input
              type="radio"
              name="editor"
              checked={preset() === "custom"}
              onChange={() => setPreset("custom")}
            />
            <span>Custom</span>
            <span class="settings-hint">
              <code>{"{path}"}</code> <code>{"{line}"}</code> <code>{"{col}"}</code> 자리표시자, URL
              또는 명령
            </span>
          </label>
          <Show when={preset() === "custom"}>
            <input
              class="field mono settings-input"
              value={custom()}
              onInput={(e) => {
                setCustom(e.currentTarget.value)
                setCustomEdited(true)
              }}
              placeholder="nvim-open {path}:{line} 또는 myeditor://open?file={path}&line={line}"
              aria-label="Custom editor"
              spellcheck={false}
            />
          </Show>
          <div class="settings-preview mono" aria-live="polite">
            → {preview()}
          </div>
        </fieldset>

        <fieldset class="settings-section">
          <legend>Files</legend>
          <div class="settings-seg">
            <For each={["tree", "flat"] as const}>
              {(mode) => (
                <button
                  type="button"
                  class="btn"
                  aria-pressed={files() === mode ? "true" : "false"}
                  onClick={() => setFiles(mode)}
                >
                  {mode === "tree" ? "Tree" : "Flat"}
                </button>
              )}
            </For>
          </div>
        </fieldset>

        <fieldset class="settings-section">
          <legend>Theme</legend>
          <div class="settings-seg">
            <For
              each={
                [
                  ["forest", "Forest"],
                  ["contrast", "Contrast"],
                  ["dracula", "Dracula"],
                ] as const
              }
            >
              {([id, label]) => (
                <button
                  type="button"
                  class="btn"
                  aria-pressed={theme() === id ? "true" : "false"}
                  disabled={saving()}
                  onClick={() => applyTheme(id)}
                >
                  {label}
                </button>
              )}
            </For>
          </div>
        </fieldset>

        <fieldset class="settings-section">
          <legend>Appearance</legend>
          <div class="settings-seg">
            <For
              each={
                [
                  ["system", "System"],
                  ["light", "Light"],
                  ["dark", "Dark"],
                ] as const
              }
            >
              {([id, label]) => (
                <button
                  type="button"
                  class="btn"
                  aria-pressed={appearance() === id ? "true" : "false"}
                  disabled={saving()}
                  onClick={() => applyAppearance(id)}
                >
                  {label}
                </button>
              )}
            </For>
          </div>
        </fieldset>

        <fieldset class="settings-section">
          <legend>Browser opener</legend>
          <input
            class="field mono settings-input"
            value={opener()}
            onInput={(e) => setOpener(e.currentTarget.value)}
            aria-label="Browser opener command"
            spellcheck={false}
          />
          <span class="settings-hint">soopgil 이 URL 을 열 때와 editor 링크를 열 때 쓰는 명령</span>
        </fieldset>

        <fieldset class="settings-section">
          <legend>Plugins</legend>
          <input
            class="field mono settings-input"
            value={plugins()}
            onInput={(e) => setPlugins(e.currentTarget.value)}
            aria-label="Plugins"
            spellcheck={false}
          />
          <span class="settings-hint">
            내장 이름(herdr) 또는 모듈 절대 경로, 쉼표로 구분 — 다음 서버 시작 때 반영
          </span>
        </fieldset>

        <div class="settings-footer">
          <span class="settings-hint">
            <kbd>⌘</kbd>
            <kbd>Enter</kbd> save · <kbd>Esc</kbd> close
          </span>
          <span class="settings-spacer" />
          <button type="button" class="btn" onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-primary"
            disabled={!loaded() || saving()}
            onClick={() => void save()}
          >
            Save
          </button>
        </div>
      </div>
    </dialog>
  )
}
