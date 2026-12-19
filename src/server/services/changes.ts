import { realpath } from "node:fs/promises"
import { isAbsolute } from "node:path"
import { Context, Data, Effect, Layer } from "effect"
import type {
  ChangeFile,
  ChangeGroup,
  ChangesSnapshot,
  ChangesTarget,
  DiffResponse,
} from "../../shared/changes.ts"
import { type GitError, GitService } from "./git.ts"

// HTTP 상태를 함께 갖는 실패 — 잘못된 입력(400)과 git 실패(409/500)를 route 가 그대로 응답한다
export class ChangesError extends Data.TaggedError("ChangesError")<{
  readonly status: number
  readonly message: string
}> {}

const badRequest = (message: string) => new ChangesError({ status: 400, message })
const fromGit = (e: GitError) =>
  new ChangesError({ status: 409, message: e.stderr.trim() || `${e.command} 실패 (${e.exitCode})` })

// 외부 diff·textconv·색이 끼면 patch 를 파싱할 수 없다
const DIFF_OPTIONS = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--no-relative",
  "--find-renames",
]
// client 는 5000 행까지 그리므로 그보다 조금 더 읽어 넘침을 알 수 있게 한다
const DIFF_CAP = { maxBytes: 6 * 1024 * 1024, maxLines: 5100 }
const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i

export interface FileRef {
  readonly group: ChangeGroup
  readonly path: string
  readonly oldPath?: string
}

export interface DiscardFile extends FileRef {
  readonly status: string
}

interface StatusEntry {
  path: string
  oldPath?: string
  status: string
}

// ── 파싱 ─────────────────────────────────────────────────────────────────────

function nulRecords(text: string): string[] {
  const records = text.split("\0")
  if (records[records.length - 1] === "") records.pop()
  return records
}

interface ParsedStatus {
  staged: StatusEntry[]
  unstaged: StatusEntry[]
  untracked: StatusEntry[]
  conflict: StatusEntry[]
  head: string | null
}

// `git status --porcelain=v2 --branch -z` — git.js parseStatus 포트, unmerged 는 conflict 로 따로 모은다
export function parseStatus(text: string): ParsedStatus {
  const records = nulRecords(text)
  const out: ParsedStatus = { staged: [], unstaged: [], untracked: [], conflict: [], head: null }
  for (let i = 0; i < records.length; i++) {
    const entry = records[i]!
    if (entry.startsWith("# branch.oid ")) {
      const value = entry.slice(13)
      out.head = value === "(initial)" ? null : value
      continue
    }
    if (entry.startsWith("# ") || entry.startsWith("! ")) continue
    if (entry.startsWith("? ")) {
      out.untracked.push({ path: entry.slice(2), status: "?" })
      continue
    }
    const kind = entry[0]
    const fields = kind === "1" ? 8 : kind === "2" ? 9 : 10
    let end = -1
    for (let n = 0; n < fields; n++) end = entry.indexOf(" ", end + 1)
    const xy = entry.slice(2, 4)
    const path = entry.slice(end + 1)
    const oldPath = kind === "2" ? records[++i] : undefined
    if (kind === "u") {
      out.conflict.push({ path, status: "U" })
      continue
    }
    const renamed = (c: string | undefined) => (c === "R" || c === "C") && oldPath !== undefined
    if (xy[0] !== ".") {
      out.staged.push({ path, status: xy[0]!, ...(renamed(xy[0]) ? { oldPath } : {}) })
    }
    if (xy[1] !== ".") {
      out.unstaged.push({ path, status: xy[1]!, ...(renamed(xy[1]) ? { oldPath } : {}) })
    }
  }
  return out
}

interface Numstat {
  added: number | null
  deleted: number | null
  binary: boolean
}

// `git diff --numstat -z` — rename 은 path 자리가 비고 old/new 가 따로 온다
function parseNumstat(text: string): Map<string, Numstat> {
  const records = nulRecords(text)
  const stats = new Map<string, Numstat>()
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    const first = record.indexOf("\t")
    const second = record.indexOf("\t", first + 1)
    const a = record.slice(0, first)
    const d = record.slice(first + 1, second)
    const binary = a === "-" && d === "-"
    let path = record.slice(second + 1)
    if (!path) {
      i++ // old path
      path = records[++i]!
    }
    stats.set(path, {
      added: binary ? null : Number(a),
      deleted: binary ? null : Number(d),
      binary,
    })
  }
  return stats
}

// `git diff --name-status -z`
function parseNameStatus(text: string): StatusEntry[] {
  const records = nulRecords(text)
  const entries: StatusEntry[] = []
  for (let i = 0; i < records.length; i++) {
    const code = records[i]!
    const first = records[++i]!
    if (code[0] === "R" || code[0] === "C") {
      entries.push({ path: records[++i]!, oldPath: first, status: code[0] })
    } else entries.push({ path: first, status: code[0]! })
  }
  return entries
}

function toFile(group: ChangeGroup, entry: StatusEntry, stat: Numstat | undefined): ChangeFile {
  return {
    id: `${group}:${entry.path}`,
    path: entry.path,
    ...(entry.oldPath !== undefined ? { oldPath: entry.oldPath } : {}),
    group,
    status: entry.status,
    added: stat ? stat.added : 0,
    deleted: stat ? stat.deleted : 0,
    binary: stat?.binary ?? false,
    image: IMAGE.test(entry.path),
  }
}

// 사용자가 준 경로가 저장소 밖을 가리키지 못하게 한다 — mutation·worktree 읽기 전에 검사
export function isSafePath(path: string): boolean {
  if (!path || path.includes("\0") || isAbsolute(path)) return false
  return !path.split(/[\\/]/).includes("..")
}

function filePaths(file: FileRef): string[] {
  return file.oldPath && file.oldPath !== file.path ? [file.oldPath, file.path] : [file.path]
}

// ── 서비스 ───────────────────────────────────────────────────────────────────

interface Endpoints {
  base: string | null
  head: string | null
  title: string
}

class ChangesService extends Context.Service<
  ChangesService,
  {
    readonly snapshot: (
      root: string,
      target: ChangesTarget,
    ) => Effect.Effect<ChangesSnapshot, ChangesError>
    readonly diff: (
      root: string,
      target: ChangesTarget,
      file: FileRef,
      context: number,
    ) => Effect.Effect<DiffResponse, ChangesError>
    readonly blob: (
      root: string,
      target: ChangesTarget,
      file: FileRef,
      side: "old" | "new",
    ) => Effect.Effect<Uint8Array<ArrayBuffer> | null, ChangesError>
    readonly stage: (root: string, paths: readonly string[]) => Effect.Effect<void, ChangesError>
    readonly unstage: (root: string, paths: readonly string[]) => Effect.Effect<void, ChangesError>
    readonly apply: (
      root: string,
      patch: string,
      reverse: boolean,
    ) => Effect.Effect<void, ChangesError>
    readonly discard: (
      root: string,
      files: readonly DiscardFile[],
    ) => Effect.Effect<void, ChangesError>
    readonly commit: (root: string, message: string) => Effect.Effect<string, ChangesError>
  }
>()("soopgil/Changes") {}

export { ChangesService }

export const ChangesServiceLive = Layer.effect(
  ChangesService,
  Effect.gen(function* () {
    const git = yield* GitService

    const run = (root: string, args: string[]) => git.run(root, args).pipe(Effect.mapError(fromGit))
    const write = (root: string, args: string[], stdin?: string) =>
      git.write(root, args, stdin).pipe(Effect.mapError(fromGit))

    // 요청의 root 가 실제 worktree 최상위인지 — 하위 폴더나 임의 경로로 mutation 하지 않도록
    const checkRoot = (root: string) =>
      Effect.gen(function* () {
        const top = yield* git
          .run(root, ["rev-parse", "--show-toplevel"])
          .pipe(Effect.mapError(() => badRequest(`git 저장소가 아닙니다: ${root}`)))
        // git 은 symlink 를 푼 경로(/tmp → /private/tmp)를 돌려주므로 양쪽 다 실제 경로로 비교한다
        const same = yield* Effect.promise(
          async () => (await realpath(root)) === (await realpath(top.trimEnd())),
        )
        if (!same) return yield* Effect.fail(badRequest(`worktree 최상위가 아닙니다: ${root}`))
      })

    const checkPaths = (paths: readonly string[]) =>
      paths.length > 0 && paths.every(isSafePath)
        ? Effect.void
        : Effect.fail(badRequest("잘못된 경로"))

    const resolveCommit = (root: string, rev: string) =>
      git.run(root, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`]).pipe(
        Effect.map((s) => s.trim()),
        Effect.mapError(() => badRequest(`commit 을 찾을 수 없습니다: ${rev}`)),
      )

    // 한 commit 의 비교 시작점: first parent, root commit 이면 empty tree
    const commitBase = (root: string, sha: string) =>
      Effect.gen(function* () {
        const parents = (yield* run(root, ["rev-list", "--parents", "-n", "1", sha]))
          .trim()
          .split(" ")
        if (parents[1]) return parents[1]
        return (yield* run(root, ["hash-object", "-t", "tree", "/dev/null"])).trim()
      })

    const endpoints = (
      root: string,
      target: Exclude<ChangesTarget, { kind: "working" }>,
    ): Effect.Effect<Endpoints, ChangesError> =>
      Effect.gen(function* () {
        if (target.kind === "commit") {
          const head = yield* resolveCommit(root, target.rev)
          const base = yield* commitBase(root, head)
          const subject = (yield* run(root, ["log", "-1", "--format=%s", head])).trim()
          return { base, head, title: subject }
        }
        const [from, head] = yield* Effect.all([
          resolveCommit(root, target.from),
          resolveCommit(root, target.to),
        ])
        const base = target.mergeBase ? (yield* run(root, ["merge-base", from, head])).trim() : from
        return { base, head, title: `${target.from}${target.mergeBase ? "..." : ".."}${target.to}` }
      })

    // untracked 파일 줄 수 — `diff --no-index` 의 numstat 은 차이가 있으면 exit 1 이다
    const untrackedStat = (root: string, path: string) =>
      git
        .runRaw(root, [
          "diff",
          "--no-index",
          "--numstat",
          "-z",
          ...DIFF_OPTIONS,
          "--",
          "/dev/null",
          path,
        ])
        .pipe(
          Effect.map((r): Numstat => {
            const [a = "0", d = "0"] = r.stdout.split("\t")
            const binary = a === "-"
            return { added: binary ? null : Number(a), deleted: binary ? null : Number(d), binary }
          }),
        )

    const snapshot = (root: string, target: ChangesTarget) =>
      Effect.gen(function* () {
        if (target.kind !== "working") {
          const ep = yield* endpoints(root, target)
          const scope = [ep.base!, ep.head!, "--"]
          const [stats, names] = yield* Effect.all(
            [
              run(root, ["diff", ...DIFF_OPTIONS, "--numstat", "-z", ...scope]),
              run(root, ["diff", ...DIFF_OPTIONS, "--name-status", "-z", ...scope]),
            ],
            { concurrency: 2 },
          )
          const numstat = parseNumstat(stats)
          return {
            root,
            title: ep.title,
            base: ep.base,
            head: ep.head,
            hasHead: true,
            files: parseNameStatus(names).map((e) => toFile("commit", e, numstat.get(e.path))),
          } satisfies ChangesSnapshot
        }
        const status = parseStatus(
          yield* run(root, [
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--renames",
            "--untracked-files=all",
          ]),
        )
        const [stagedText, unstagedText] = yield* Effect.all(
          [
            run(root, ["diff", ...DIFF_OPTIONS, "--numstat", "-z", "--cached"]),
            run(root, ["diff", ...DIFF_OPTIONS, "--numstat", "-z"]),
          ],
          { concurrency: 2 },
        )
        const staged = parseNumstat(stagedText)
        const unstaged = parseNumstat(unstagedText)
        const untracked = yield* Effect.forEach(
          status.untracked,
          (e) => untrackedStat(root, e.path).pipe(Effect.map((s) => toFile("untracked", e, s))),
          { concurrency: 8 },
        )
        return {
          root,
          title: "Working tree",
          base: null,
          head: status.head,
          hasHead: status.head !== null,
          files: [
            ...status.conflict.map((e) => toFile("conflict", e, undefined)),
            ...status.staged.map((e) => toFile("staged", e, staged.get(e.path))),
            ...status.unstaged.map((e) => toFile("unstaged", e, unstaged.get(e.path))),
            ...untracked,
          ],
        } satisfies ChangesSnapshot
      })

    const diff = (root: string, target: ChangesTarget, file: FileRef, context: number) =>
      Effect.gen(function* () {
        yield* checkPaths(filePaths(file))
        const options = [...DIFF_OPTIONS, `-U${context}`]
        let args: string[]
        if (file.group === "untracked") {
          args = ["diff", "--no-index", ...options, "--", "/dev/null", `./${file.path}`]
        } else {
          let scope: string[]
          if (file.group === "commit") {
            if (target.kind === "working")
              return yield* Effect.fail(badRequest("commit 대상이 아닙니다"))
            const ep = yield* endpoints(root, target)
            scope = [ep.base!, ep.head!]
          } else if (file.group === "staged") scope = ["--cached"]
          // 충돌 파일의 index 는 stage 1~3 으로 갈라져 combined diff 가 되므로, HEAD 와 비교해 marker 를 그대로 보인다
          else if (file.group === "conflict") scope = ["HEAD"]
          else scope = []
          args = ["--literal-pathspecs", "diff", ...options, ...scope, "--", ...filePaths(file)]
        }
        const out = yield* git.runCapped(root, args, DIFF_CAP)
        // --no-index 는 차이가 있으면 1 로 끝난다. 끊은 경우는 우리가 죽인 것이다
        const ok =
          out.truncated || out.exitCode === 0 || (file.group === "untracked" && out.exitCode === 1)
        if (!ok)
          return yield* Effect.fail(new ChangesError({ status: 409, message: out.stderr.trim() }))
        return { patch: out.text, truncated: out.truncated } satisfies DiffResponse
      })

    const blob = (root: string, target: ChangesTarget, file: FileRef, side: "old" | "new") =>
      Effect.gen(function* () {
        yield* checkPaths(filePaths(file))
        const oldPath = file.oldPath ?? file.path
        const worktree = () =>
          Effect.promise(async () => {
            const f = Bun.file(`${root}/${file.path}`)
            return (await f.exists()) ? new Uint8Array(await f.arrayBuffer()) : null
          })
        let spec: string
        switch (file.group) {
          case "commit": {
            if (target.kind === "working")
              return yield* Effect.fail(badRequest("commit 대상이 아닙니다"))
            const ep = yield* endpoints(root, target)
            spec = side === "old" ? `${ep.base}:${oldPath}` : `${ep.head}:${file.path}`
            break
          }
          case "staged":
            spec = side === "old" ? `HEAD:${oldPath}` : `:${file.path}`
            break
          case "unstaged":
            if (side === "new") return yield* worktree()
            spec = `:${file.path}`
            break
          default:
            // untracked 는 old 쪽이 없고, conflict 는 HEAD 와 작업 트리를 비교한다
            if (side === "new") return yield* worktree()
            if (file.group === "untracked") return null
            spec = `HEAD:${file.path}`
        }
        const out = yield* git.runBytes(root, ["cat-file", "blob", spec])
        return out.exitCode === 0 ? out.bytes : null
      })

    const stage = (root: string, paths: readonly string[]) =>
      Effect.gen(function* () {
        yield* checkRoot(root)
        yield* checkPaths(paths)
        yield* write(root, ["--literal-pathspecs", "add", "-A", "--", ...paths])
      })

    const unstage = (root: string, paths: readonly string[]) =>
      Effect.gen(function* () {
        yield* checkRoot(root)
        yield* checkPaths(paths)
        const head = yield* git.runRaw(root, ["rev-parse", "--verify", "-q", "HEAD"])
        // 첫 commit 전에는 reset 할 HEAD 가 없어 index 에서 빼기만 한다
        yield* write(
          root,
          head.exitCode === 0
            ? ["--literal-pathspecs", "reset", "-q", "--", ...paths]
            : ["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--", ...paths],
        )
      })

    const apply = (root: string, patch: string, reverse: boolean) =>
      Effect.gen(function* () {
        yield* checkRoot(root)
        // patch 안의 경로도 저장소 밖을 가리키면 안 된다
        for (const m of patch.matchAll(/^(?:---|\+\+\+) (?:a\/|b\/)?(.+)$/gm)) {
          if (m[1] !== "/dev/null" && !isSafePath(m[1]!))
            return yield* Effect.fail(badRequest("잘못된 patch 경로"))
        }
        yield* write(
          root,
          ["apply", "--cached", "--whitespace=nowarn", ...(reverse ? ["-R"] : []), "-"],
          patch,
        )
      })

    // git.js discard 규칙 — 되돌릴 수 없으므로 client 가 확인을 받은 뒤에만 부른다
    const discard = (root: string, files: readonly DiscardFile[]) =>
      Effect.gen(function* () {
        yield* checkRoot(root)
        yield* checkPaths(files.flatMap(filePaths))
        for (const file of files) {
          const lp = ["--literal-pathspecs"]
          switch (file.group) {
            case "untracked":
              yield* write(root, [...lp, "clean", "-f", "-d", "--", file.path])
              break
            case "unstaged":
              yield* write(root, [...lp, "restore", "--worktree", "--", ...filePaths(file)])
              break
            case "staged":
              if (file.status === "A") {
                yield* write(root, [...lp, "rm", "-f", "-q", "--", file.path])
              } else if ((file.status === "R" || file.status === "C") && file.oldPath) {
                yield* write(root, [
                  ...lp,
                  "restore",
                  "--staged",
                  "--worktree",
                  "--source=HEAD",
                  "--",
                  file.oldPath,
                ])
                yield* write(root, [...lp, "rm", "-f", "-q", "--", file.path])
              } else {
                yield* write(root, [
                  ...lp,
                  "restore",
                  "--staged",
                  "--worktree",
                  "--source=HEAD",
                  "--",
                  ...filePaths(file),
                ])
              }
              break
            default:
              return yield* Effect.fail(badRequest(`${file.group} 파일은 discard 할 수 없습니다`))
          }
        }
      })

    const commit = (root: string, message: string) =>
      Effect.gen(function* () {
        yield* checkRoot(root)
        if (!message.trim()) return yield* Effect.fail(badRequest("commit 메시지를 입력하세요"))
        yield* write(root, ["commit", "-q", "-m", message])
        return (yield* run(root, ["rev-parse", "HEAD"])).trim()
      })

    return { snapshot, diff, blob, stage, unstage, apply, discard, commit }
  }),
)
