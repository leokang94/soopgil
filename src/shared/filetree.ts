// 파일 경로 목록에서 트리를 만들고, 단일 자식 디렉토리를 압축하고,
// 주어진 collapsed-dir 집합에 따라 표시 순서 목록을 생성하는 순수 모델.
// 디렉토리는 파일보다 먼저, 같은 레벨에서는 알파벳 순으로 정렬한다.

export interface TreeFile {
  kind: "file"
  // 파일을 식별하는 고유 키 (ChangeFile.id 와 같은 값)
  id: string
  // 전체 경로
  path: string
  // 이 레벨에서의 표시 이름 (basename)
  name: string
  depth: number
}

export interface TreeDir {
  kind: "dir"
  // 디렉토리 자체 ID — collapsed 집합의 키로 쓴다
  id: string
  // 압축된 체인에서 보여줄 이름 (예: "src/server")
  name: string
  depth: number
  children: readonly TreeNode[]
}

export type TreeNode = TreeFile | TreeDir

// buildTree 의 입력으로 필요한 파일 정보만 뽑는다
export interface FileLike {
  readonly id: string
  readonly path: string
}

// 단일 디렉토리 세그먼트를 나타내는 내부 구조
interface DirBucket {
  dirs: Map<string, DirBucket>
  files: FileLike[]
}

function newBucket(): DirBucket {
  return { dirs: new Map(), files: [] }
}

// 경로를 세그먼트로 나누어 버킷 트리에 삽입
function insertFile(root: DirBucket, file: FileLike) {
  const parts = file.path.split("/")
  let cur = root
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i]!
    if (!cur.dirs.has(seg)) cur.dirs.set(seg, newBucket())
    cur = cur.dirs.get(seg)!
  }
  cur.files.push(file)
}

// GitHub-style 단일 자식 체인 압축: 자식 디렉토리가 하나이고 파일이 없으면 합친다
function compact(prefix: string, bucket: DirBucket): [string, DirBucket] {
  if (bucket.files.length === 0 && bucket.dirs.size === 1) {
    const [childName, childBucket] = [...bucket.dirs.entries()][0]!
    const merged = prefix ? `${prefix}/${childName}` : childName
    return compact(merged, childBucket)
  }
  return [prefix, bucket]
}

// 버킷을 TreeNode 배열로 변환 (디렉토리 먼저, 알파벳 순)
function bucketToNodes(bucket: DirBucket, depth: number, parentPath: string): readonly TreeNode[] {
  const dirs: TreeDir[] = []
  for (const [rawSeg, childBucket] of bucket.dirs) {
    const [compactedName, compactedBucket] = compact(rawSeg, childBucket)
    // 압축된 경로를 디렉토리 ID 로 사용 (부모 경로 포함)
    const fullPath = parentPath ? `${parentPath}/${compactedName}` : compactedName
    const children = bucketToNodes(compactedBucket, depth + 1, fullPath)
    dirs.push({ kind: "dir", id: fullPath, name: compactedName, depth, children })
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name))

  const files: TreeFile[] = bucket.files.map((f) => {
    const slash = f.path.lastIndexOf("/")
    const name = slash < 0 ? f.path : f.path.slice(slash + 1)
    return { kind: "file", id: f.id, path: f.path, name, depth }
  })
  files.sort((a, b) => a.name.localeCompare(b.name))

  return [...dirs, ...files]
}

/** 파일 목록에서 트리 노드 배열을 만든다 */
export function buildTree(files: readonly FileLike[]): readonly TreeNode[] {
  const root = newBucket()
  for (const f of files) insertFile(root, f)
  return bucketToNodes(root, 0, "")
}

/**
 * 트리에서 collapsed-dir 집합을 반영한 표시 순서 파일 ID 목록을 만든다.
 * 디렉토리 자체는 순서 목록에 포함하지 않으며 (j/k 이동은 파일 단위),
 * collapsed 된 디렉토리 아래의 파일은 건너뛴다.
 */
export function visibleOrder(
  nodes: readonly TreeNode[],
  collapsed: ReadonlySet<string>,
): readonly string[] {
  const result: string[] = []

  function walk(list: readonly TreeNode[]) {
    for (const node of list) {
      if (node.kind === "file") {
        result.push(node.id)
      } else {
        if (!collapsed.has(node.id)) {
          walk(node.children)
        }
      }
    }
  }

  walk(nodes)
  return result
}
