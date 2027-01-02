// URL 내비게이션 파라미터 설계
//   sel   — 선택된 커밋 해시 또는 "uncommitted". view/rev/range/target/t/root 와 겹치지 않는다.
//   pane  — "diff" 로 설정하면 diff 모드. 없거나 "detail" 이면 detail 모드.
//   file  — diff 모드에서 열린 파일 경로. URLSearchParams 가 인코딩한다.
//   group — diff 모드에서 열린 파일의 group("staged"·"unstaged" 등). file 과 함께 쓴다.
//           없으면 경로만으로 매칭한다(구 URL 하위 호환).
// 이 네 파라미터만 pushState/popstate 로 관리한다.
// 나머지(root, t, target, view, rev, range 등)는 그대로 보존한다.

// ADE 가 실은 override 중 keys 만 뺀 search("?…" 또는 ""). 지울 것이 없으면 null — replaceState 를 건너뛴다
export function withoutThemeOverride(
  search: string,
  keys: readonly ("theme" | "appearance")[],
): string | null {
  const p = new URLSearchParams(search)
  if (!keys.some((k) => p.has(k))) return null
  for (const k of keys) p.delete(k)
  const s = p.toString()
  return s ? `?${s}` : ""
}

export type NavState =
  | { kind: "graph" }
  | { kind: "detail"; sel: string }
  | { kind: "diff"; sel: string; file: string | null; group: string | null }

export function parseNav(search: string): NavState {
  const p = new URLSearchParams(search)
  const sel = p.get("sel")
  const pane = p.get("pane")
  const file = p.get("file")
  if (!sel) return { kind: "graph" }
  if (pane === "diff") return { kind: "diff", sel, file, group: p.get("group") }
  return { kind: "detail", sel }
}

// current: 현재 window.location.search (변수 보존용). next: 적용할 nav 상태.
// root·t·target·view·rev·range 등 모르는 파라미터를 모두 그대로 둔다.
export function navToSearch(current: string, next: NavState): string {
  const p = new URLSearchParams(current)
  // nav 파라미터만 지운다
  p.delete("sel")
  p.delete("pane")
  p.delete("file")
  p.delete("group")

  switch (next.kind) {
    case "graph":
      break
    case "detail":
      p.set("sel", next.sel)
      break
    case "diff":
      p.set("sel", next.sel)
      p.set("pane", "diff")
      if (next.file !== null) p.set("file", next.file)
      if (next.group !== null) p.set("group", next.group)
      break
  }

  return p.toString()
}
