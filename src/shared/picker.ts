// gg의 브랜치 선택 오버레이 상태 머신을 TypeScript로 포팅
// picker.go의 PickerState + 순수 함수들을 그대로 이식한다

export interface BranchEntry {
  readonly name: string
  /** @main/@current 토큰은 "@main (main)" 형태로 표시 */
  readonly displayName: string
  readonly isLocal: boolean
}

export interface PickerState {
  readonly visible: boolean
  readonly items: readonly BranchEntry[]
  readonly query: string
  /** 커서 위치: 0=All 퀵 로우, 1=Focus 퀵 로우, 2+=filteredItems() 인덱스 */
  readonly cursor: number
  readonly selected: ReadonlySet<string>
  readonly pickOrder: readonly string[]
  readonly mainBranch: string
  readonly currentBranch: string
}

export function createPickerState(mainBranch = "", currentBranch = ""): PickerState {
  return {
    visible: false,
    items: [],
    query: "",
    cursor: 0,
    selected: new Set(),
    pickOrder: [],
    mainBranch,
    currentBranch,
  }
}

/** query의 모든 문자가 name에 부분 수열로 나타나면 true (대소문자 무시) */
export function fuzzyMatch(query: string, name: string): boolean {
  if (!query) return true
  const q = [...query.toLowerCase()]
  let qi = 0
  for (const c of name.toLowerCase()) {
    if (qi < q.length && c === q[qi]) qi++
  }
  return qi === q.length
}

/** PickOrder가 정확히 [@all] 한 항목인지 확인 */
export function isPickedAll(state: Pick<PickerState, "pickOrder">): boolean {
  return state.pickOrder.length === 1 && state.pickOrder[0] === "@all"
}

/** PickOrder가 Focus 상태인지 확인: 빈 슬라이스 또는 @main/@current 순열 */
export function isPickedFocus(state: Pick<PickerState, "pickOrder">): boolean {
  if (state.pickOrder.length === 0) return true
  if (state.pickOrder.length === 2) {
    return (
      (state.pickOrder[0] === "@main" && state.pickOrder[1] === "@current") ||
      (state.pickOrder[0] === "@current" && state.pickOrder[1] === "@main")
    )
  }
  return false
}

/**
 * 표시할 항목 목록 (퀵 로우 제외).
 * 선택된 항목은 항상 맨 위에 pick 순서대로, 그 뒤에 필터와 일치하는 미선택 항목이 온다.
 */
export function filteredItems(state: PickerState): BranchEntry[] {
  // @all은 퀵 로우로 처리되므로 pinnedSet에서 제외
  const pinnedSet = new Set(state.pickOrder.filter((t) => t !== "@all"))

  // Pick order에 따라 선택된 항목 먼저
  const pinned: BranchEntry[] = []
  for (const token of state.pickOrder) {
    if (token === "@all") continue
    if (token === "@main" || token === "@current") {
      const resolved = token === "@main" ? state.mainBranch : state.currentBranch
      const displayName = resolved && resolved !== token ? `${token} (${resolved})` : token
      pinned.push({ name: token, displayName, isLocal: true })
      continue
    }
    const item = state.items.find((it) => it.name === token)
    if (item) pinned.push(item)
  }

  // 선택 안 된 항목 중 필터에 맞는 것 (p.Items는 이미 local→remote, 알파벳 순)
  const rest = state.items.filter(
    (item) => !pinnedSet.has(item.name) && fuzzyMatch(state.query, item.name),
  )

  return [...pinned, ...rest]
}

/** 화면에 표시되는 총 행 수 (퀵 로우 2개 + filteredItems) */
export function totalRows(state: PickerState): number {
  return 2 + filteredItems(state).length
}

/** name을 선택 목록에 추가하거나 제거 */
export function togglePick(state: PickerState, name: string): PickerState {
  const selected = new Set(state.selected)
  let pickOrder = [...state.pickOrder]
  if (selected.has(name)) {
    selected.delete(name)
    pickOrder = pickOrder.filter((n) => n !== name)
  } else {
    selected.add(name)
    pickOrder.push(name)
  }
  return { ...state, selected, pickOrder }
}

/** PickOrder와 Selected에서 token 제거 */
export function removeToken(state: PickerState, token: string): PickerState {
  const selected = new Set(state.selected)
  selected.delete(token)
  const pickOrder = state.pickOrder.filter((n) => n !== token)
  return { ...state, selected, pickOrder }
}

/** snapshot의 localBranches, remoteBranches로 BranchEntry 목록 생성 (local → remote, 각 그룹 내 정렬됨) */
export function buildPickerItems(
  localBranches: readonly string[],
  remoteBranches: readonly string[],
): BranchEntry[] {
  const locals = [...localBranches]
    .sort()
    .map((name): BranchEntry => ({ name, displayName: name, isLocal: true }))
  // remoteBranches는 이미 정렬됨; /HEAD 항목은 picker에서 제외
  const remotes = remoteBranches
    .filter((name) => !name.endsWith("/HEAD"))
    .map((name): BranchEntry => ({ name, displayName: name, isLocal: false }))
  return [...locals, ...remotes]
}

/**
 * 현재 selection으로 PickerState 초기화 (picker 열기 시 호출).
 * gg app.go:646-658 과 동일:
 *   - @all 선택 → PickOrder=["@all"]
 *   - Focus (빈 배열 또는 [@main,@current]) → PickOrder=[] (Focus 퀵 로우로 표시)
 *   - 그 외 → PickOrder=selection 그대로
 */
export function openPicker(
  state: PickerState,
  items: BranchEntry[],
  selection: readonly string[] | null | undefined,
): PickerState {
  const sel = selection ?? []
  const tempOrder = { pickOrder: [...sel] }

  let selected: Set<string>
  let pickOrder: string[]

  if (isPickedAll(tempOrder)) {
    selected = new Set(["@all"])
    pickOrder = ["@all"]
  } else if (isPickedFocus(tempOrder)) {
    // Focus: pickOrder 비움 — isPickedFocus()가 true를 반환하므로 Focus 퀵 로우가 체크됨
    selected = new Set()
    pickOrder = []
  } else {
    selected = new Set(sel)
    pickOrder = [...sel]
  }

  return {
    ...state,
    visible: true,
    items,
    query: "",
    cursor: 0,
    selected,
    pickOrder,
  }
}

/**
 * `f` 키: Focus ↔ 이전 선택 토글 (gg app.go FocusToggle 과 동일).
 * - Focus 상태면 previous 로 복귀하고 previous 는 비운다 (previous 가 없으면 null = 아무것도 안 함)
 * - 그 외에는 현재 선택을 previous 에 보관하고 Focus 로 전환한다
 */
export function focusToggle(
  branches: readonly string[],
  previous: readonly string[],
): { branches: readonly string[]; previous: readonly string[] } | null {
  if (isPickedFocus({ pickOrder: branches })) {
    return previous.length > 0 ? { branches: previous, previous: [] } : null
  }
  return { branches: ["@main", "@current"], previous: branches }
}
