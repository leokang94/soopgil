// Shiki 를 main thread 밖에서 — 큰 diff 의 tokenize 가 스크롤·입력을 막지 않게 한다.
// grammar 는 처음 보는 language 일 때만 불러오고, regex 는 wasm 없는 JavaScript engine 을 쓴다
import type { HighlighterCore, LanguageInput } from "shiki/core"
import { createHighlighterCore } from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"
import type { GrammarState } from "shiki/types"
import type { HighlightRequest, HighlightResponse } from "./highlight.ts"

type Loader = () => Promise<{ default: LanguageInput }>

// diff.ts languageOf 가 돌려줄 수 있는 id 만 — 목록에 없는 grammar 는 bundle 에 넣지 않는다
const LOADERS: Record<string, Loader> = {
  typescript: () => import("shiki/dist/langs/typescript.mjs"),
  tsx: () => import("shiki/dist/langs/tsx.mjs"),
  javascript: () => import("shiki/dist/langs/javascript.mjs"),
  jsx: () => import("shiki/dist/langs/jsx.mjs"),
  json: () => import("shiki/dist/langs/json.mjs"),
  jsonc: () => import("shiki/dist/langs/jsonc.mjs"),
  css: () => import("shiki/dist/langs/css.mjs"),
  scss: () => import("shiki/dist/langs/scss.mjs"),
  html: () => import("shiki/dist/langs/html.mjs"),
  vue: () => import("shiki/dist/langs/vue.mjs"),
  svelte: () => import("shiki/dist/langs/svelte.mjs"),
  shellscript: () => import("shiki/dist/langs/shellscript.mjs"),
  fish: () => import("shiki/dist/langs/fish.mjs"),
  yaml: () => import("shiki/dist/langs/yaml.mjs"),
  markdown: () => import("shiki/dist/langs/markdown.mjs"),
  rust: () => import("shiki/dist/langs/rust.mjs"),
  toml: () => import("shiki/dist/langs/toml.mjs"),
  go: () => import("shiki/dist/langs/go.mjs"),
  python: () => import("shiki/dist/langs/python.mjs"),
  ruby: () => import("shiki/dist/langs/ruby.mjs"),
  lua: () => import("shiki/dist/langs/lua.mjs"),
  java: () => import("shiki/dist/langs/java.mjs"),
  kotlin: () => import("shiki/dist/langs/kotlin.mjs"),
  swift: () => import("shiki/dist/langs/swift.mjs"),
  c: () => import("shiki/dist/langs/c.mjs"),
  cpp: () => import("shiki/dist/langs/cpp.mjs"),
  sql: () => import("shiki/dist/langs/sql.mjs"),
  xml: () => import("shiki/dist/langs/xml.mjs"),
  graphql: () => import("shiki/dist/langs/graphql.mjs"),
  nix: () => import("shiki/dist/langs/nix.mjs"),
  docker: () => import("shiki/dist/langs/docker.mjs"),
  make: () => import("shiki/dist/langs/make.mjs"),
}

const THEME = "github-dark-default"
const CHUNK = 200

let highlighter: Promise<HighlighterCore> | null = null
const loaded = new Map<string, Promise<void>>()

function core(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({
    themes: [import("shiki/dist/themes/github-dark-default.mjs")],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  })
  return highlighter
}

async function ensureLang(h: HighlighterCore, lang: string): Promise<boolean> {
  const loader = LOADERS[lang]
  if (!loader) return false
  let pending = loaded.get(lang)
  if (!pending) {
    pending = loader().then((m) => h.loadLanguage(m.default))
    loaded.set(lang, pending)
  }
  await pending
  return true
}

self.onmessage = async (event: MessageEvent<HighlightRequest>) => {
  const { id, lang, streams } = event.data
  const h = await core()
  if (!(await ensureLang(h, lang))) {
    self.postMessage({ id, streams: [] } satisfies HighlightResponse)
    return
  }
  // stream 하나 = 한 hunk 의 한쪽(old/new) 연속 줄. grammar 상태를 chunk 사이로 이어 여러 줄 문자열·주석을 맞게 칠한다
  const result = streams.map((lines) => {
    const out: { text: string; color?: string; fontStyle?: number }[][] = []
    let grammarState: GrammarState | undefined
    for (let i = 0; i < lines.length; i += CHUNK) {
      const chunk = lines.slice(i, i + CHUNK)
      const tokenized = h.codeToTokens(chunk.join("\n"), {
        lang,
        theme: THEME,
        grammarState,
        tokenizeMaxLineLength: 4000,
      })
      grammarState = tokenized.grammarState
      chunk.forEach((text, j) => {
        const tokens = (tokenized.tokens[j] ?? []).map((t) => ({
          text: t.content,
          ...(t.color ? { color: t.color } : {}),
          ...(t.fontStyle ? { fontStyle: t.fontStyle } : {}),
        }))
        // Shiki 가 CR 등을 떨어뜨리면 남은 글자를 색 없이 붙여 원문 길이를 맞춘다
        const length = tokens.reduce((n, t) => n + t.text.length, 0)
        if (length < text.length) tokens.push({ text: text.slice(length) })
        out.push(tokens)
      })
    }
    return out
  })
  self.postMessage({ id, streams: result } satisfies HighlightResponse)
}
