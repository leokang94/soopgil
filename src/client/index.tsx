import { render } from "@solidjs/web"
import { createEffect, createSignal, Show } from "solid-js"
import type { RepoSnapshot } from "../shared/schemas.ts"

function getRoot(): string {
  return new URLSearchParams(window.location.search).get("root") ?? ""
}

async function fetchSnapshot(root: string): Promise<RepoSnapshot | null> {
  if (!root) return null
  const res = await fetch(`/api/snapshot?root=${encodeURIComponent(root)}`)
  if (!res.ok) return null
  return res.json() as Promise<RepoSnapshot>
}

function App() {
  // SolidJS 2의 createEffect는 (compute, effectFn) 두 인자를 받는다
  // compute가 의존성을 추적하고, effectFn이 변경 시 사이드 이펙트를 수행한다
  const [root] = createSignal(getRoot())
  const [snapshot, setSnapshot] = createSignal<RepoSnapshot | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [fetchError, setFetchError] = createSignal<string | null>(null)

  createEffect(
    () => root(),
    (currentRoot) => {
      if (!currentRoot) {
        setSnapshot(null)
        return
      }
      setLoading(true)
      setSnapshot(null)
      setFetchError(null)
      void fetchSnapshot(currentRoot)
        .then((data) => {
          setSnapshot(data)
          setLoading(false)
        })
        .catch((e) => {
          setFetchError(String(e))
          setLoading(false)
        })
    },
  )

  return (
    <main style={{ padding: "2rem", "font-family": "monospace" }}>
      <Show when={loading()}>
        <p>Loading…</p>
      </Show>
      <Show when={fetchError()}>{(e) => <p style={{ color: "red" }}>Error: {e()}</p>}</Show>
      <Show when={snapshot()}>
        {(s) => (
          <div>
            <h1 style={{ "font-size": "1.2rem", margin: "0 0 0.5rem" }}>
              {s().root.split("/").at(-1)}
            </h1>
            <p style={{ color: "#888", margin: "0 0 1rem" }}>
              {s().branch ?? "(detached)"} — {s().mainBranch} 기준
            </p>
            <ul style={{ "list-style": "none", padding: 0, margin: 0 }}>
              {s()
                .commits.slice(0, 50)
                .map((c) => (
                  <li
                    style={{
                      display: "flex",
                      gap: "1rem",
                      padding: "0.2rem 0",
                      "border-bottom": "1px solid #222",
                    }}
                  >
                    <span style={{ color: "#f7c948", "min-width": "5rem" }}>{c.shortHash}</span>
                    <span style={{ flex: "1", color: "#aaa" }}>{c.subject}</span>
                    <span style={{ color: "#555" }}>{c.author}</span>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </Show>
      <Show when={!root()}>
        <p>
          URL에 <code>?root=/path/to/repo</code>를 추가하세요.
        </p>
      </Show>
    </main>
  )
}

const mount = document.getElementById("app")
if (mount) render(() => <App />, mount)
