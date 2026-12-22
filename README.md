# soopgil

숲길 (soopgil, "forest path") — a local, browser-based git graph + changes viewer with review-to-agent support.

## What it is

soopgil starts a localhost server bound to your git repository and opens the UI in your browser. It replaces two older tools: `gg` (Go TUI git graph) and the herdr-app `my-git-graph` / `my-git-changes` mods.

Branch selection is per worktree in `.git-graph/selection.json` and is fully compatible with gg.

## Install

```bash
brew install leokang94/tap/soopgil   # macOS (arm64/x64), Linux (x64/arm64)
soopgil update                       # or: brew upgrade soopgil
```

Prebuilt binaries are also attached to each [GitHub Release](https://github.com/leokang94/soopgil/releases).

From source: `bun install && bun run build` produces `dist/soopgil`.

## Usage

```bash
soopgil [path]          # open the graph for the repo at path (default: cwd)
soopgil show <rev>      # open changes for one commit
soopgil diff <a>..<b>   # open a range comparison
soopgil status          # open working tree changes
soopgil update          # upgrade to the latest release (brew installs); the running server is replaced on next launch

# Flags
--no-open               # print the URL instead of opening a browser
--port <n>              # use a specific port (default: random)
--version               # print the version
```

One server per user; a second `soopgil` invocation reuses the running server. After an upgrade, the first invocation replaces a server left running by the previous version.

## Config

`~/.config/soopgil/config.json` (or `$XDG_CONFIG_HOME/soopgil/config.json`):

| Key       | Type                 | Default                     | Description                                                  |
| --------- | -------------------- | --------------------------- | ------------------------------------------------------------ |
| `plugins` | `string[]`           | `[]`                        | First-party plugin names or absolute paths to plugin modules |
| `open`    | `string[]`           | `["open"]` / `["xdg-open"]` | Browser-open command                                         |
| `files`   | `"tree"` \| `"flat"` | `"tree"`                    | Initial file-list display mode in the Changes view           |

Example: `{"plugins": ["herdr"], "files": "flat"}`

## Development

```bash
bun run dev             # Vite dev client + API server with HMR
bun run check           # Biome lint + tsc type check
bun test                # run test suite
```

## Release

Bump `version` in `package.json`, merge, then push a `v<version>` tag. The Release workflow builds the four platform tarballs and matching Homebrew bottles, publishes a GitHub Release, and updates `Formula/soopgil.rb` in [leokang94/homebrew-tap](https://github.com/leokang94/homebrew-tap) using the `TAP_DEPLOY_KEY` secret (a write deploy key of that repo). Because the formula is bottled, `brew install` pours the prebuilt binary and never runs Homebrew's source-build checks (Xcode version etc.).
