// gg の resolve.go を TypeScript に移植
// Token (@main, @current, @all) を git ref 名に解決し、first-parent ルールを決める

export interface ResolveResult {
  // git log に渡す引数 (--all または ref 名のリスト)
  readonly refs: readonly string[]
  // first-parent モードを使うか (Focus かつ main ≠ current のとき)
  readonly firstParent: boolean
}

// 利用可能な ref を検索するためのコールバック — Git サービスに依存しない純関数テスト用
export interface RefResolver {
  // ローカルブランチ refs/heads/<name> が存在するか
  localBranchExists: (name: string) => boolean
  // origin/<name> が存在するか
  originBranchExists: (name: string) => boolean
}

// ブランチ名を解決: ローカル優先、次に origin/<name>。どちらも存在しなければ undefined
export function resolveBranchRef(name: string, resolver: RefResolver): string | undefined {
  if (resolver.localBranchExists(name)) return name
  if (resolver.originBranchExists(name)) return `origin/${name}`
  return undefined
}

// ref が実際に存在するか (ローカル・リモート・タグを含む短い ref 名)
export function refExists(name: string, resolver: RefResolver): boolean {
  // ローカルブランチ、origin/<name>、またはそのまま (タグや完全な ref など)
  if (resolver.localBranchExists(name)) return true
  if (resolver.originBranchExists(name)) return true
  return false
}

// 選択トークンを解決して git log 引数を返す
// gg の ResolveSelection と完全に等価
export function resolveSelection(
  sel: readonly string[],
  mainBranch: string,
  currentBranch: string | undefined,
  resolver: RefResolver,
): ResolveResult {
  // @all があれば全体モード
  if (sel.includes("@all")) {
    return { refs: ["--all"], firstParent: false }
  }

  const isFocusSel = isFocusTokens(sel)
  const seen = new Set<string>()
  const refs: string[] = []

  for (const token of sel) {
    let ref: string | undefined
    if (token === "@main") {
      ref = resolveBranchRef(mainBranch, resolver)
    } else if (token === "@current") {
      if (currentBranch) ref = resolveBranchRef(currentBranch, resolver)
    } else {
      if (refExists(token, resolver)) ref = token
    }
    if (ref && !seen.has(ref)) {
      seen.add(ref)
      refs.push(ref)
    }
  }

  if (refs.length === 0) {
    // 解決できなかった場合は Focus にフォールバック
    // 既に Focus トークンで呼ばれている場合は --all を返して無限再帰を防ぐ
    if (isFocusSel) return { refs: ["--all"], firstParent: false }
    return resolveSelection(["@main", "@current"], mainBranch, currentBranch, resolver)
  }

  // first-parent: 選択が正確に @main + @current で、かつ両ブランチが異なる場合のみ
  const firstParent = isFocusSel && !!mainBranch && !!currentBranch && mainBranch !== currentBranch

  return { refs, firstParent }
}

// sel が @main と @current だけを含む (順不同) か
function isFocusTokens(sel: readonly string[]): boolean {
  if (sel.length !== 2) return false
  return (
    (sel[0] === "@main" && sel[1] === "@current") || (sel[0] === "@current" && sel[1] === "@main")
  )
}

// gitMainBranch と同じ優先順位でメインブランチを決定 — gg の main.go と一致
export function pickMainBranch(
  localBranches: ReadonlySet<string>,
  originBranches: ReadonlySet<string>,
  originHeadTarget: string | undefined,
): string {
  // 1. ローカルの main / master
  if (localBranches.has("main")) return "main"
  if (localBranches.has("master")) return "master"
  // 2. origin/HEAD のターゲット
  if (originHeadTarget) return originHeadTarget
  // 3. origin の main / master
  if (originBranches.has("main")) return "main"
  if (originBranches.has("master")) return "master"
  return "main"
}
