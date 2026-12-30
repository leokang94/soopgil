# soopgil

soopgil (숲길, "forest path") is a local, browser-based git graph + changes viewer with review-to-agent. The CLI starts a localhost server bound to the repo you run it in and opens the UI in your browser. It replaces two older tools of the author: `gg` (Go TUI git graph) and the herdr-app mods `my-git-graph` / `my-git-changes`.

## Principles

- **The core depends on nothing but git and the OS.** Integrations with specific tools (herdr `hc`, tmux, Tern, omp, Claude Code, …) are **plugins**. The core ships only generic built-ins: clipboard copy, writing a file, and the OS browser opener. That opener's command is configurable.
- Local only: the server binds `127.0.0.1` and requires a random per-server token on every request. The token is in the URL as `t` and stays there, so another device that reloads the same address can get in (for example a Tern browser block shown in the iOS app). The first request with it also sets a cookie, which the page's API and SSE requests use.
- One codebase in TypeScript. Bun is the runtime, the server and the compiler. `bun build --compile` produces a single `soopgil` binary with the built client embedded.

## Stack

- Server: `Bun.serve` + Effect v4 (`effect`, `@effect/platform-bun`). Git, Watch, Selection, Agents (review targets), Config and Plugins are Effect services/layers. Errors are tagged.
- The API contract is defined once with Effect `Schema` in `src/shared/` and imported by both server and client. Requests are JSON. Live updates use Server-Sent Events.
- Client: SolidJS 2 (`solid-js`, `@solidjs/web`), built with Vite 8 + `@solidjs/vite-plugin`. Effect handles data fetching and error handling. Diff syntax colours come from the Geist Mono Highlight colour font (no tokenizer, no worker).
- Tooling: Biome (lint + format), `tsc --noEmit` (TypeScript 7), `bun test`, and GitHub Actions CI.

## Layout

- `src/cli/`: argument parsing, server discovery or reuse, and opening the browser.
- `src/server/`: HTTP routes, services, git access, watch → SSE.
- `src/shared/`: Schemas and pure logic shared by both sides (graph layout, diff parsing, search, review message).
- `src/client/`: the Solid app.
- `src/plugins/`: the plugin API types. First-party plugins live in `plugins/<name>/` and are bundled but disabled until the config enables them.
- `integrations/<app>/`: packages that run inside other apps and drive soopgil only through its CLI. `integrations/tern/` is a Tern plugin package (Luau, `plugin.toml`) with palette commands, keys and browser-block opening, plus the `bin/soopgil-tern-open` opener. It is not part of the binary; Tern installs it from the repo.
- `test/`: `bun test` suites. Git tests build throwaway repos in temp dirs.

## CLI

- `soopgil [path]` opens the graph for the repo containing `path` (default: cwd).
- `soopgil show <rev>` opens the changes for one commit. `soopgil diff [<a>..<b>]` opens a range; without a range argument it defaults to `<main>...HEAD`, where `<main>` is resolved with `pickMainBranch`+`resolveBranchRef` from `src/shared/resolve.ts`. `soopgil status` opens the working tree.
- `soopgil update` compares with the latest GitHub Release. For a brew install it runs `brew update` and then `brew upgrade leokang94/tap/soopgil`. For other installs it prints what to do instead. The next launch replaces the old server through the `/health` version check.
- Flags: `--no-open` prints the URL instead of opening it; `--port <n>`; `--target <id>` adds `target=<id>` to the opened URL (pre-selects the review target in the UI).
- One server per user. The CLI reuses it when it is alive (state in `$XDG_STATE_HOME/soopgil/server.json`, or `~/.local/state/soopgil/server.json`) and serves any number of repos, keyed by worktree root.

## Compatibility with gg

- Branch selection is per worktree in `<worktree>/.git-graph/selection.json`, as `{"branches": [...], "previous": [...]}`. Entries are short ref names or the tokens `@main`, `@current` and `@all`. A missing or empty value means Focus (`@main` + `@current`, drawn first-parent when main ≠ current). The file is globally gitignored by the author's dotfiles. gg and soopgil must read and write it identically.

## Config

`$XDG_CONFIG_HOME/soopgil/config.json` (or `~/.config/soopgil/config.json`). Example: `{"plugins": ["herdr", "/abs/path/to/plugin.ts"], "open": ["open"], "files": "tree", "editor": "vscode://file/{path}:{line}:{col}"}`. Each plugin is either a first-party name or a path to a module whose default export is a plugin.

Keys:

- `plugins`: an array of plugin names or paths. Changes apply on the next server start.
- `open`: the browser open command. It also opens editor URLs.
- `files`: `"tree"` | `"flat"`, default `"tree"`. The initial file-list display mode in the Changes view.
- `editor`: a URL template string or a command array, with `{path}`, `{line}` and `{col}` filled in. It is used by `o` / **Open**.
- `theme`: `"forest"` | `"contrast"` | `"dracula"`, default `"forest"`. The palette.
- `appearance`: `"system"` | `"light"` | `"dark"`, default `"system"`. The server injects both as `data-theme` / `data-appearance` on `<html>` when it serves `index.html`, so the first paint already has the right theme. `t` cycles the appearance and Settings previews both live.

The server reads the config per request. The in-app Settings menu (`GET`/`PUT /api/config`) keeps unknown keys and writes through symlinks.

## Plugin API (review targets first; other hook kinds may come later)

A plugin is `{ name, reviewTargets?: ReviewTargetProvider }`. A provider lists the targets that are available right now (`id`, `label`, optional `detail`/`group`) and sends a review message to one of them. Both operations are Effects with typed errors. The core always offers the built-in targets **Copy to clipboard** and **Save to file**, then the targets of every enabled plugin. The review UI lets the user choose among them.

## Conventions

- Comments are in Korean, explain why rather than what, and are never work logs.
- No defensive code for states that cannot happen. Fix root causes.
- Every behavior change gets a `bun test` case at the level where the bug would show.
- `bun run check` (Biome + `tsc`) and `bun test` must pass before every commit.
- File and directory names are kebab-case (`diff-view.tsx`, `graph-list.tsx`, `geist-mono-highlight.woff2`). The only exceptions are conventional root files that tools look up by name (`README.md`, `AGENTS.md`, `DESIGN.md`, `LICENSE`). Biome `useFilenamingConvention` enforces this for code files.
