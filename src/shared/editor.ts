// 설정의 editor 템플릿을 실제로 실행할 argv 로 바꾼다 — server 가 spawn 하고, 설정 메뉴가 미리보기로 쓴다.
import type { Editor } from "./schemas.ts"

export interface EditorLocation {
  readonly path: string
  readonly line: number
  readonly col: number
}

// VS Code 와 dotfiles 의 OpenInNvim.app 이 함께 처리하는 형식이라 기본값으로 둔다
export const DEFAULT_EDITOR: Editor = "vscode://file/{path}:{line}:{col}"

function fill(template: string, loc: EditorLocation, path: string): string {
  return template
    .replaceAll("{path}", path)
    .replaceAll("{line}", String(loc.line))
    .replaceAll("{col}", String(loc.col))
}

/**
 * URL 템플릿은 opener(open/xdg-open) 로 넘긴다. URL 안의 경로는 공백 등만 encodeURI 로 막고
 * `/` 는 그대로 둔다 — `vscode://file/%2FUsers…` 처럼 통째로 인코딩하면 handler 마다 해석이 갈린다.
 * 명령 템플릿은 각 인자 안의 자리표시자만 채운다(shell 을 거치지 않으므로 경로를 quote 하지 않는다).
 */
export function editorArgv(
  editor: Editor,
  opener: readonly string[],
  loc: EditorLocation,
): string[] {
  if (typeof editor === "string") return [...opener, fill(editor, loc, encodeURI(loc.path))]
  return editor.map((arg) => fill(arg, loc, loc.path))
}
