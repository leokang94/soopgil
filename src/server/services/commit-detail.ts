import { Context, Effect, Layer } from "effect"
import type { CommitDetail, Ref } from "../../shared/schemas.ts"
import { avatarUrl } from "../avatar.ts"
import { type GitError, GitService } from "./git.ts"

// NUL 로 구분된 필드: hash, parents, author name, author email, author date, committer name, committer email, commit date, raw body
// %B = subject + 본문 전체; %x00 로 구분해 파싱 후 첫 줄을 subject, 나머지를 body 로 분리한다
const SHOW_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B"

const HEADS = "refs/heads/"
const REMOTES = "refs/remotes/"
const TAGS = "refs/tags/"
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

const REF_FORMAT =
  "%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(symref)"

interface ParsedRef {
  name: string
  hash: string
  type: "commit" | "tag" | "other"
  peeled: string
  peeledType: string
}

function parseRefs(text: string): ParsedRef[] {
  const result: ParsedRef[] = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    const parts = line.split("\0")
    const [name = "", hash = "", type = "", peeled = "", peeledType = ""] = parts
    if (!name || !hash) continue
    result.push({
      name,
      hash,
      type: type === "commit" ? "commit" : type === "tag" ? "tag" : "other",
      peeled,
      peeledType,
    })
  }
  return result
}

// 주어진 commit hash 를 가리키는 ref 만 수집한다
function refsForCommit(text: string, commitHash: string): Ref[] {
  const refs: Ref[] = []
  for (const r of parseRefs(text)) {
    let resolvedHash: string | null = null
    if (r.name.startsWith(HEADS) && r.type === "commit") {
      resolvedHash = r.hash
    } else if (r.name.startsWith(REMOTES) && r.type === "commit") {
      resolvedHash = r.hash
    } else if (r.name.startsWith(TAGS)) {
      resolvedHash =
        r.type === "commit"
          ? r.hash
          : r.peeledType === "commit" && OID.test(r.peeled)
            ? r.peeled
            : null
    }
    if (resolvedHash !== commitHash) continue

    if (r.name.startsWith(HEADS)) {
      refs.push({
        type: "branch",
        name: r.name.slice(HEADS.length),
        hash: commitHash,
        current: false,
      })
    } else if (r.name.startsWith(REMOTES)) {
      refs.push({
        type: "remote",
        name: r.name.slice(REMOTES.length),
        hash: commitHash,
        current: false,
      })
    } else if (r.name.startsWith(TAGS)) {
      refs.push({ type: "tag", name: r.name.slice(TAGS.length), hash: commitHash, current: false })
    }
  }
  return refs
}

class CommitDetailService extends Context.Service<
  CommitDetailService,
  {
    readonly getDetail: (root: string, rev: string) => Effect.Effect<CommitDetail, GitError>
  }
>()("soopgil/CommitDetail") {}

export { CommitDetailService }

export const CommitDetailServiceLive = Layer.effect(
  CommitDetailService,
  Effect.gen(function* () {
    const git = yield* GitService

    // rev 를 commit hash 로 단일 해석 — 옵션 주입과 annotated tag 를 함께 처리한다
    const resolveCommit = (root: string, rev: string) =>
      git
        .run(root, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`])
        .pipe(Effect.map((s) => s.trim()))

    const getDetail = (root: string, rev: string) =>
      Effect.gen(function* () {
        // rev 를 먼저 단일 commit hash 로 검증한다
        const commitHash = yield* resolveCommit(root, rev)

        const [showOut, refsText, headBranch] = yield* Effect.all(
          [
            git.run(root, ["show", "-s", `--format=${SHOW_FORMAT}`, commitHash]),
            git.run(root, ["for-each-ref", `--format=${REF_FORMAT}`, HEADS, REMOTES, TAGS]),
            // detached HEAD 이면 실패 — 그 경우 빈 문자열로 대체한다
            git.run(root, ["symbolic-ref", "-q", "--short", "HEAD"]).pipe(
              Effect.map((s) => s.trim()),
              Effect.orElseSucceed(() => ""),
            ),
          ],
          { concurrency: "unbounded" },
        )

        // git show 출력: 첫 줄이 format 결과, NUL 구분
        const raw = showOut.trimEnd()
        const parts = raw.split("\0")
        if (parts.length < 9) {
          return yield* Effect.fail(
            new (class extends Error {
              _tag = "GitError" as const
            })(`예상치 못한 git show 출력`) as never,
          )
        }
        const [
          hash = "",
          parentsStr = "",
          author = "",
          authorEmail = "",
          atStr = "",
          committer = "",
          committerEmail = "",
          ctStr = "",
          ...bodyParts
        ] = parts

        // %B 에 NUL 이 없으면 bodyParts[0] 에 전체가 담긴다
        const fullBody = bodyParts.join("\0")
        const nlIdx = fullBody.indexOf("\n")
        const subject = nlIdx === -1 ? fullBody.trimEnd() : fullBody.slice(0, nlIdx)
        // subject 뒤 빈 줄 하나를 건너뛰고 나머지가 body
        const afterSubject = nlIdx === -1 ? "" : fullBody.slice(nlIdx + 1)
        const body = afterSubject.startsWith("\n")
          ? afterSubject.slice(1).trimEnd()
          : afterSubject.trimEnd()

        const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : []

        // 현재 branch 에 해당하는 ref 만 current: true 로 표시한다
        const refs = refsForCommit(refsText, hash).map((r) =>
          r.type === "branch" && r.name === headBranch ? { ...r, current: true } : r,
        )

        const avatar = avatarUrl(authorEmail)
        return {
          hash,
          shortHash: hash.slice(0, 7),
          parents,
          author,
          authorEmail,
          ...(avatar !== undefined ? { authorAvatar: avatar } : {}),
          authorDate: Number(atStr) || 0,
          committer,
          committerEmail,
          commitDate: Number(ctStr) || 0,
          subject,
          body,
          refs,
        } satisfies CommitDetail
      })

    return { getDetail }
  }),
)
