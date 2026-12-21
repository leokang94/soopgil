import { describe, expect, it } from "bun:test"
import type { FileLike, TreeDir } from "../src/shared/filetree.ts"
import { buildTree, visibleOrder } from "../src/shared/filetree.ts"

function f(id: string, path: string): FileLike {
  return { id, path }
}

describe("buildTree", () => {
  it("단일 파일 목록을 flat 하게 만든다", () => {
    const nodes = buildTree([f("a", "foo.ts")])
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).toMatchObject({ kind: "file", id: "a", name: "foo.ts", depth: 0 })
  })

  it("같은 디렉토리의 두 파일을 한 dir 아래에 묶는다", () => {
    const nodes = buildTree([f("x", "src/server/x.ts"), f("y", "src/server/y.ts")])
    // 단일 자식 체인 압축으로 src + server 가 'src/server' 로 합쳐진다
    expect(nodes).toHaveLength(1)
    const dir = nodes[0] as TreeDir
    expect(dir.kind).toBe("dir")
    expect(dir.name).toBe("src/server")
    expect(dir.id).toBe("src/server")
    expect(dir.children).toHaveLength(2)
    expect(dir.children.map((n) => n.kind)).toEqual(["file", "file"])
  })

  it("서로 다른 디렉토리의 파일은 분리된다", () => {
    const nodes = buildTree([
      f("a", "src/client/a.ts"),
      f("b", "src/server/b.ts"),
      f("c", "root.ts"),
    ])
    // root 레벨: dir 'src' + file 'root.ts'
    expect(nodes).toHaveLength(2)
    expect(nodes[0]?.kind).toBe("dir")
    expect(nodes[1]?.kind).toBe("file")
    const src = nodes[0] as TreeDir
    // src 아래 두 디렉토리: client, server (알파벳 순)
    expect(src.children).toHaveLength(2)
    expect(src.children[0]).toMatchObject({ kind: "dir", name: "client" })
    expect(src.children[1]).toMatchObject({ kind: "dir", name: "server" })
  })

  it("디렉토리가 파일보다 먼저, 알파벳 순으로 정렬된다", () => {
    const nodes = buildTree([f("z", "z.ts"), f("a", "a.ts"), f("d", "dir/d.ts")])
    // dir 먼저, 그 다음 파일 순 (알파벳)
    expect(nodes[0]?.kind).toBe("dir")
    expect(nodes[1]).toMatchObject({ kind: "file", name: "a.ts" })
    expect(nodes[2]).toMatchObject({ kind: "file", name: "z.ts" })
  })

  it("단일 자식 체인을 압축한다 (src/server → src/server)", () => {
    // src → server → x.ts 만 있으면 'src/server' 하나로 합쳐진다
    const nodes = buildTree([f("x", "src/server/x.ts")])
    expect(nodes).toHaveLength(1)
    const dir = nodes[0] as TreeDir
    expect(dir.name).toBe("src/server")
    expect(dir.depth).toBe(0)
    expect(dir.children[0]).toMatchObject({ kind: "file", name: "x.ts", depth: 1 })
  })

  it("형제 디렉토리가 있으면 압축하지 않는다", () => {
    // src/client 와 src/server 가 함께 있으면 src 가 살아남는다
    const nodes = buildTree([f("a", "src/client/a.ts"), f("b", "src/server/b.ts")])
    expect(nodes).toHaveLength(1)
    const src = nodes[0] as TreeDir
    expect(src.name).toBe("src")
    // 각 자식 체인은 단일이므로 'client', 'server' 로 보인다
    expect(src.children[0]).toMatchObject({ kind: "dir", name: "client" })
    expect(src.children[1]).toMatchObject({ kind: "dir", name: "server" })
  })

  it("빈 목록이면 빈 배열을 반환한다", () => {
    expect(buildTree([])).toHaveLength(0)
  })
})

describe("visibleOrder", () => {
  it("flat 파일만 있으면 모두 포함한다", () => {
    const nodes = buildTree([f("a", "a.ts"), f("b", "b.ts")])
    expect(visibleOrder(nodes, new Set())).toEqual(["a", "b"])
  })

  it("collapsed 디렉토리 아래 파일은 건너뛴다", () => {
    const nodes = buildTree([f("x", "src/server/x.ts"), f("y", "src/server/y.ts")])
    const dir = nodes[0] as TreeDir
    // 디렉토리 ID 로 collapse
    const order = visibleOrder(nodes, new Set([dir.id]))
    expect(order).toHaveLength(0)
  })

  it("collapsed 디렉토리 외부의 파일은 보인다", () => {
    const nodes = buildTree([
      f("a", "src/client/a.ts"),
      f("b", "src/server/b.ts"),
      f("r", "root.ts"),
    ])
    // src/client 를 collapse
    const src = nodes[0] as TreeDir
    const clientDir = src.children[0] as TreeDir
    expect(clientDir.name).toBe("client")
    const order = visibleOrder(nodes, new Set([clientDir.id]))
    // root.ts 와 src/server/b.ts 는 보이지만 src/client/a.ts 는 안 보인다
    expect(order).toContain("r")
    expect(order).toContain("b")
    expect(order).not.toContain("a")
  })

  it("모든 디렉토리가 collapsed 면 빈 배열", () => {
    const nodes = buildTree([f("x", "src/x.ts"), f("y", "src/y.ts")])
    const dir = nodes[0] as TreeDir
    expect(visibleOrder(nodes, new Set([dir.id]))).toHaveLength(0)
  })
})
