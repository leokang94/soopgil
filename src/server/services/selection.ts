import { mkdir, rename, unlink } from "node:fs/promises"
import { Context, Data, Effect, Layer } from "effect"
import type { SelectionData } from "../../shared/schemas.ts"
import { parseSelectionFile, SELECTION_PATH, serializeSelection } from "../../shared/selection.ts"

export class SelectionError extends Data.TaggedError("SelectionError")<{
  readonly root: string
  readonly reason: string
}> {}

// 선택 파일 읽기·쓰기 서비스 — gg와 동일한 원자적 쓰기(tmp → rename)
class SelectionService extends Context.Service<
  SelectionService,
  {
    readonly read: (root: string) => Effect.Effect<SelectionData | null, SelectionError>
    readonly write: (
      root: string,
      branches: readonly string[] | null,
      previous?: readonly string[] | null,
    ) => Effect.Effect<void, SelectionError>
    readonly remove: (root: string) => Effect.Effect<void, SelectionError>
  }
>()("soopgil/Selection") {}

export { SelectionService }

export const SelectionServiceLive = Layer.effect(
  SelectionService,
  Effect.sync(() => {
    const read = (root: string): Effect.Effect<SelectionData | null, SelectionError> =>
      Effect.tryPromise({
        try: async () => {
          const file = Bun.file(`${root}/${SELECTION_PATH}`)
          if (!(await file.exists())) return null
          const text = await file.text()
          return text.trim() ? parseSelectionFile(text) : null
        },
        catch: (e) => new SelectionError({ root, reason: String(e) }),
      })

    const write = (
      root: string,
      branches: readonly string[] | null,
      previous?: readonly string[] | null,
    ): Effect.Effect<void, SelectionError> =>
      Effect.tryPromise({
        try: async () => {
          const json = serializeSelection(branches, previous)
          if (json === null) {
            await unlink(`${root}/${SELECTION_PATH}`).catch((e: NodeJS.ErrnoException) => {
              if (e.code !== "ENOENT") throw e
            })
            return
          }
          await mkdir(`${root}/.git-graph`, { recursive: true })
          const path = `${root}/${SELECTION_PATH}`
          const tmp = `${path}.tmp`
          await Bun.write(tmp, json)
          await rename(tmp, path)
        },
        catch: (e) => new SelectionError({ root, reason: String(e) }),
      })

    const remove = (root: string): Effect.Effect<void, SelectionError> =>
      Effect.tryPromise({
        try: async () => {
          await unlink(`${root}/${SELECTION_PATH}`).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "ENOENT") throw e
          })
        },
        catch: (e) => new SelectionError({ root, reason: String(e) }),
      })

    return { read, write, remove }
  }),
)
