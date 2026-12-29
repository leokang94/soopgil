import { Context, Effect, Layer } from "effect"
import { pickMainBranch, resolveSelection } from "../../shared/resolve.ts"
import type {
  CommitRow,
  Ref,
  RepoSnapshot,
  SelectionData,
  Uncommitted,
} from "../../shared/schemas.ts"
import { UNCOMMITTED } from "../../shared/schemas.ts"
import { avatarUrl } from "../avatar.ts"
import { type GitError, GitService } from "./git.ts"

const REF_FORMAT =
  "%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(symref)"
// %ct 는 graph layout 의 topo sort 가 `--date-order` 와 같은 기준(committer date)을 쓰도록 함께 받는다
const LOG_FORMAT = "--format=tformat:%H%x00%P%x00%s%x00%an%x00%ae%x00%at%x00%ct"

const HEADS = "refs/heads/"
const REMOTES = "refs/remotes/"
const ORIGIN = "refs/remotes/origin/"
const TAGS = "refs/tags/"
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const PAGE_SIZE = 400

interface ParsedRef {
  name: string
  hash: string
  type: "commit" | "tag" | "other"
  peeled: string
  peeledType: string
  symref: string
}

interface ParsedCommit {
  hash: string
  parents: string[]
  subject: string
  author: string
  authorEmail: string
  authorDate: number
  commitDate: number
}

function parseRefs(text: string): ParsedRef[] {
  const result: ParsedRef[] = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    const parts = line.split("\0")
    const [name = "", hash = "", type = "", peeled = "", peeledType = "", symref = ""] = parts
    if (!name || !hash) continue
    result.push({
      name,
      hash,
      type: type === "commit" ? "commit" : type === "tag" ? "tag" : "other",
      peeled,
      peeledType,
      symref,
    })
  }
  return result
}

function parseLog(text: string): ParsedCommit[] {
  const result: ParsedCommit[] = []
  for (const rec of text.split("\n").filter((l) => l.trim())) {
    const parts = rec.split("\0")
    if (parts.length < 7) continue
    const [
      hash = "",
      parentsStr = "",
      subject = "",
      author = "",
      authorEmail = "",
      atStr = "",
      ctStr = "",
    ] = parts
    if (!OID.test(hash)) continue
    result.push({
      hash,
      parents: parentsStr ? parentsStr.split(" ").filter(Boolean) : [],
      subject,
      author,
      authorEmail,
      authorDate: Number(atStr) || 0,
      commitDate: Number(ctStr) || 0,
    })
  }
  return result
}

function parseStatusCounts(text: string): Uncommitted | null {
  let staged = 0
  let unstaged = 0
  let untracked = 0
  let conflicts = 0
  for (const entry of text.split("\0").filter(Boolean)) {
    if (entry.length < 2) continue
    const x = entry[0]
    const y = entry[1]
    if (x === "?" && y === "?") {
      untracked++
      continue
    }
    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) {
      conflicts++
      continue
    }
    if (x && x !== " " && x !== "?") staged++
    if (y && y !== " " && y !== "?") unstaged++
  }
  if (staged === 0 && unstaged === 0 && untracked === 0 && conflicts === 0) return null
  return { staged, unstaged, untracked, conflicts }
}

function addRef(map: Map<string, Ref[]>, ref: Ref): void {
  const existing = map.get(ref.hash)
  if (existing) existing.push(ref)
  else map.set(ref.hash, [ref])
}

class SnapshotService extends Context.Service<
  SnapshotService,
  {
    readonly getRoot: (path: string) => Effect.Effect<string, GitError>
    readonly getSnapshot: (
      root: string,
      selection: SelectionData,
      skip: number,
      limit?: number,
    ) => Effect.Effect<RepoSnapshot, GitError>
  }
>()("soopgil/Snapshot") {}

export { SnapshotService }

export const SnapshotServiceLive = Layer.effect(
  SnapshotService,
  Effect.gen(function* () {
    const git = yield* GitService

    const getRoot = (path: string) =>
      git.run(path, ["rev-parse", "--show-toplevel"]).pipe(Effect.map((s) => s.trimEnd()))

    const getSnapshot = (root: string, selection: SelectionData, skip: number, limit?: number) =>
      Effect.gen(function* () {
        const [branchRaw, headRaw, refsText, statusRaw] = yield* Effect.all(
          [
            git.runRaw(root, ["symbolic-ref", "--short", "HEAD"]),
            git.runRaw(root, ["rev-parse", "HEAD"]),
            git.run(root, ["for-each-ref", `--format=${REF_FORMAT}`, HEADS, REMOTES, TAGS]),
            git.runRaw(root, ["status", "--porcelain=v1", "-z", "--no-renames"]),
          ],
          { concurrency: "unbounded" },
        )

        const branch = branchRaw.exitCode === 0 ? branchRaw.stdout.trimEnd() : undefined
        const head = headRaw.exitCode === 0 ? headRaw.stdout.trimEnd() : undefined

        const local = new Map<string, string>()
        const remote = new Map<string, string>()
        const refsByHash = new Map<string, Ref[]>()
        const remoteBranches: string[] = []
        let originHeadTarget: string | undefined

        for (const ref of parseRefs(refsText)) {
          if (ref.name.startsWith(HEADS) && ref.type === "commit") {
            const name = ref.name.slice(HEADS.length)
            local.set(name, ref.hash)
            addRef(refsByHash, { type: "branch", name, hash: ref.hash, current: name === branch })
          } else if (ref.name.startsWith(ORIGIN)) {
            if (ref.name === `${ORIGIN}HEAD` && ref.symref) {
              originHeadTarget = ref.symref.startsWith(ORIGIN)
                ? ref.symref.slice(ORIGIN.length)
                : undefined
            } else if (ref.type === "commit") {
              remote.set(ref.name.slice(ORIGIN.length), ref.hash)
              remoteBranches.push(ref.name.slice(REMOTES.length))
            }
          } else if (ref.name.startsWith(REMOTES) && ref.type === "commit") {
            remoteBranches.push(ref.name.slice(REMOTES.length))
            addRef(refsByHash, {
              type: "remote",
              name: ref.name.slice(REMOTES.length),
              hash: ref.hash,
              current: false,
            })
          } else if (ref.name.startsWith(TAGS)) {
            const hash =
              ref.type === "commit"
                ? ref.hash
                : ref.peeledType === "commit" && OID.test(ref.peeled)
                  ? ref.peeled
                  : null
            if (hash) {
              addRef(refsByHash, {
                type: "tag",
                name: ref.name.slice(TAGS.length),
                hash,
                current: false,
              })
            }
          }
        }

        const targetName = originHeadTarget
        for (const [name, hash] of remote) {
          addRef(refsByHash, {
            type: "remote",
            name: `origin/${name}`,
            hash,
            current: false,
            originHead: name === targetName || undefined,
          })
        }

        const mainBranch = pickMainBranch(new Set(local.keys()), new Set(remote.keys()), targetName)

        const resolver = {
          localBranchExists: (name: string) => local.has(name),
          originBranchExists: (name: string) => remote.has(name),
        }

        const selBranches = selection.branches ?? []
        const { refs: tipRefs, firstParent } = resolveSelection(
          selBranches.length > 0 ? selBranches : ["@main", "@current"],
          mainBranch,
          branch,
          resolver,
        )

        // HEAD 장식
        if (head) {
          const headDecoration: Ref = {
            type: "head",
            name: branch ? "HEAD →" : "HEAD",
            hash: head,
            current: true,
          }
          const existing = refsByHash.get(head)
          if (existing) existing.unshift(headDecoration)
          else refsByHash.set(head, [headDecoration])
        }

        // isDefault / synced 플래그 병합
        const defaultName =
          targetName ?? (local.has("main") ? "main" : local.has("master") ? "master" : null)
        for (const [hash, entries] of refsByHash) {
          const localNames = new Set(entries.filter((r) => r.type === "branch").map((r) => r.name))
          const merged: Ref[] = []
          for (const ref of entries) {
            // 로컬 브랜치와 origin/<name>이 같은 커밋이면 origin은 chip에서 숨긴다
            if (
              ref.type === "remote" &&
              ref.name.startsWith("origin/") &&
              localNames.has(ref.name.slice("origin/".length))
            )
              continue
            const synced =
              ref.type === "branch" &&
              entries.some((r) => r.type === "remote" && r.name === `origin/${ref.name}`)
            const isDefault = ref.name === defaultName || ref.name === `origin/${defaultName}`
            merged.push({
              ...ref,
              ...(synced ? { synced: true } : {}),
              ...(isDefault ? { isDefault: true } : {}),
            })
          }
          refsByHash.set(hash, merged)
        }

        // limit 명시 시(live refresh) 해당 값 사용, 없으면 PAGE_SIZE; 최대 5000으로 클램프
        const pageSize = limit != null ? Math.min(limit, 5000) : PAGE_SIZE
        const logArgs: string[] = [
          "log",
          LOG_FORMAT,
          "--date-order",
          `--skip=${skip}`,
          `-n${pageSize + 1}`,
        ]
        if (firstParent) logArgs.push("--first-parent")
        if (tipRefs[0] === "--all") logArgs.push("--all")
        else logArgs.push(...tipRefs)

        const logText = yield* git.run(root, logArgs)
        const commits = parseLog(logText)
        const hasMore = commits.length > pageSize
        if (hasMore) commits.pop()

        const uncommitted = parseStatusCounts(statusRaw.stdout)
        const rows: CommitRow[] = []
        // 작업 트리 행은 그래프 맨 위 한 번만 — 다음 페이지(skip > 0)에 다시 넣으면 중복된다
        if (uncommitted && skip === 0) {
          rows.push({
            hash: UNCOMMITTED,
            shortHash: UNCOMMITTED,
            parents: head ? [head] : [],
            author: "",
            authorEmail: "",
            authorDate: 0,
            // 작업 트리는 항상 그래프 맨 위에 와야 하므로 가장 최신 시각으로 둔다
            commitDate: Number.MAX_SAFE_INTEGER,
            subject: "Uncommitted changes",
            refs: [],
            uncommitted,
          })
        }
        for (const c of commits) {
          rows.push({
            hash: c.hash,
            shortHash: c.hash.slice(0, 7),
            parents: c.parents,
            author: c.author,
            authorEmail: c.authorEmail,
            authorAvatar: avatarUrl(c.authorEmail),
            authorDate: c.authorDate,
            commitDate: c.commitDate,
            subject: c.subject,
            refs: refsByHash.get(c.hash) ?? [],
          })
        }

        return {
          root,
          branch,
          head,
          originHead: targetName ? `origin/${targetName}` : undefined,
          mainBranch,
          localBranches: [...local.keys()],
          remoteBranches: remoteBranches.sort(),
          selection,
          commits: rows,
          hasMore,
        } satisfies RepoSnapshot
      })

    return { getRoot, getSnapshot }
  }),
)
