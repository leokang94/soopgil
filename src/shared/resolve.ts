// gg 의 resolve.go 를 옮긴 것 — selection.json 을 gg 와 똑같이 해석해야 해서 동작을 그대로 맞춘다.
// Token(@main, @current, @all)을 git ref 이름으로 풀고 first-parent 여부를 정한다

export interface ResolveResult {
  // git log 에 넘길 인자(--all 또는 ref 이름 목록)
  readonly refs: readonly string[]
  // first-parent 로 그릴지(Focus 이고 main ≠ current 일 때)
  readonly firstParent: boolean
}

// ref 존재 여부를 묻는 callback — Git service 없이 순수 함수로 테스트하려고 분리했다
export interface RefResolver {
  // 로컬 브랜치 refs/heads/<name> 이 있는지
  localBranchExists: (name: string) => boolean
  // origin/<name> 이 있는지
  originBranchExists: (name: string) => boolean
}

// 브랜치 이름 풀기: 로컬 우선, 다음 origin/<name>. 둘 다 없으면 undefined
export function resolveBranchRef(name: string, resolver: RefResolver): string | undefined {
  if (resolver.localBranchExists(name)) return name
  if (resolver.originBranchExists(name)) return `origin/${name}`
  return undefined
}

// 선택 항목이 로컬 브랜치나 origin/<name> 으로 실재하는지
export function refExists(name: string, resolver: RefResolver): boolean {
  // 태그·전체 ref 이름은 실재로 치지 않는다
  if (resolver.localBranchExists(name)) return true
  if (resolver.originBranchExists(name)) return true
  return false
}

// 선택 token 을 풀어 git log 인자를 돌려준다 — gg 의 ResolveSelection 과 결과가 같아야 한다
export function resolveSelection(
  sel: readonly string[],
  mainBranch: string,
  currentBranch: string | undefined,
  resolver: RefResolver,
): ResolveResult {
  // @all 이 있으면 전체 모드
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
    // 아무것도 못 풀면 Focus 로 돌아간다.
    // 이미 Focus token 으로 불렸다면 --all 을 돌려 무한 재귀를 막는다
    if (isFocusSel) return { refs: ["--all"], firstParent: false }
    return resolveSelection(["@main", "@current"], mainBranch, currentBranch, resolver)
  }

  // first-parent 는 선택이 정확히 @main + @current 이고 두 브랜치가 다를 때만
  const firstParent = isFocusSel && !!mainBranch && !!currentBranch && mainBranch !== currentBranch

  return { refs, firstParent }
}

// sel 이 @main 과 @current 만 담고 있는지(순서 무관)
function isFocusTokens(sel: readonly string[]): boolean {
  if (sel.length !== 2) return false
  return (
    (sel[0] === "@main" && sel[1] === "@current") || (sel[0] === "@current" && sel[1] === "@main")
  )
}

// gg 의 main.go(gitMainBranch)와 같은 우선순위로 main 브랜치를 정한다
export function pickMainBranch(
  localBranches: ReadonlySet<string>,
  originBranches: ReadonlySet<string>,
  originHeadTarget: string | undefined,
): string {
  // 1. 로컬 main / master
  if (localBranches.has("main")) return "main"
  if (localBranches.has("master")) return "master"
  // 2. origin/HEAD 가 가리키는 브랜치
  if (originHeadTarget) return originHeadTarget
  // 3. origin 의 main / master
  if (originBranches.has("main")) return "main"
  if (originBranches.has("master")) return "master"
  return "main"
}
