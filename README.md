# soopgil

숲길 (soopgil, "forest path") — a local, browser-based git graph + changes viewer with review-to-agent support.

## What it is

soopgil starts a localhost server bound to your git repository and opens the UI in your browser. It replaces two older tools: `gg` (Go TUI git graph) and the herdr-app `my-git-graph` / `my-git-changes` mods.

Branch selection is per worktree in `.git-graph/selection.json` and is fully compatible with gg.

The graph is laid out like GitKraken: a branch/tag column joined to each commit, then the graph, message, author, date and SHA. Selecting a commit opens its details (author, committer, parents, body, files) on the right. Selecting a file widens that panel into the diff; `Esc` goes back.

Commit nodes show the author's avatar. The browser loads it from GitHub for `users.noreply.github.com` addresses and from Gravatar for other addresses. Gravatar receives a hash of the email, not the email itself. When an image cannot load, for example offline, the node shows the author's initial.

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
soopgil diff [<a>..<b>] # open a range comparison; without a range, defaults to <main>...HEAD
soopgil status          # open working tree changes
soopgil update          # upgrade to the latest release (brew installs); the running server is replaced on next launch

# Flags
--no-open               # print the URL instead of opening a browser
--port <n>              # use a specific port (default: random)
--target <id>           # pre-select a review target in the UI (e.g. tern:5)
--version               # print the version
```

One server per user; a second `soopgil` invocation reuses the running server. After an upgrade, the first invocation replaces a server left running by the previous version.

## Config

`~/.config/soopgil/config.json` (or `$XDG_CONFIG_HOME/soopgil/config.json`). Edit it by hand or from **Settings** in the app header (key `,`). Settings keeps unknown keys and writes through a symlink, so a dotfiles-managed file stays a symlink.

| Key          | Type                                      | Default                               | Description                                                                                                                                                     |
| ------------ | ----------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins`    | `string[]`                                | `[]`                                  | First-party plugin names or absolute paths to plugin modules. Applied on the next server start                                                                  |
| `open`       | `string[]`                                | `["open"]` / `["xdg-open"]`           | Browser-open command, also used for editor URLs                                                                                                                 |
| `files`      | `"tree"` \| `"flat"`                      | `"tree"`                              | Initial file-list display mode in the Changes view                                                                                                              |
| `editor`     | `string` \| `string[]`                    | `"vscode://file/{path}:{line}:{col}"` | How `o` / **Open** opens a working-tree file. A string is a URL opened with `open`; an array is a command. `{path}` (absolute), `{line}`, `{col}` are filled in |
| `theme`      | `"forest"` \| `"contrast"` \| `"dracula"` | `"forest"`                            | Color palette. `forest`: trail-map greens. `contrast`: high-contrast same hues. `dracula`: official Dracula/Alucard palette                                     |
| `appearance` | `"system"` \| `"light"` \| `"dark"`       | `"system"`                            | Light/dark mode override. `system` follows the OS preference. Togglable with the `t` key                                                                        |

Example: `{"plugins": ["herdr"], "files": "flat", "editor": ["code", "-g", "{path}:{line}:{col}"]}`

Any app that handles `vscode://file/…:L:C` links works with the default, e.g. a URL handler that forwards them to a running nvim.

## Tern

Tern users get two halves that work together:

- **soopgil plugin `tern`** (`"plugins": ["tern"]` in the config): coding agents running in Tern panes become review targets.
- **Tern plugin package** in `integrations/tern/`: soopgil commands in Tern's palette (⌘K) and keymap, opening soopgil in Tern browser blocks.

```bash
tern plugin install github.com/leokang94/soopgil/integrations/tern
```

| Command (action)           | Default key | Does                                                                                          |
| -------------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `plugin.soopgil.graph`     | ⌃⌘G         | Git graph of the focused pane's repo (on a soopgil block: that block's repo)                  |
| `plugin.soopgil.status`    | ⌃⌘S         | Working tree changes                                                                          |
| `plugin.soopgil.show`      |             | Asks for a rev (default `HEAD`)                                                               |
| `plugin.soopgil.diff`      |             | Asks for a range; empty means `<main>...HEAD`                                                 |
| `plugin.soopgil.open_in`   |             | Graph in a location chosen for this time only                                                 |
| `plugin.soopgil.open_mode` |             | Default location: **new tab** (default), **new pane** beside the focused one, default browser |
| `plugin.soopgil.pop_out`   |             | Reopens the focused soopgil block's page in the default browser                               |

- A soopgil block already showing the same page (repo, view, rev or range, and review target) is focused instead of opening another. A page left on an old server port (after an upgrade) is never reloaded, since that would drop its unsent review queue. A new block opens next to it instead.
- Remote-host panes work: the plugin's host half runs `soopgil` on the machine the pane lives on, and the page opens in a browser block on that host, whose `127.0.0.1` Tern loads through the host. Install soopgil and this Tern plugin on that host too. The default browser, and **pop out**, only reach this machine's own soopgil, so remote pages always open as browser blocks.
- The same path lets the commands run from Tern on iOS, which cannot start processes itself.
- When the focused pane, or another pane in its tab, runs a coding agent, the page opens with that agent preselected as the review target (`--target tern:<pane>`; needs the soopgil `tern` plugin enabled).
- Rebind in Tern's `settings.json`, e.g. `"keybinds": {"cmd+shift+g": "plugin.soopgil.graph"}`.
- Default browser means soopgil's own `open` command.

To make `soopgil` typed in a Tern terminal open in place of that pane (the shell comes back when the page closes), point `open` at the bundled opener. Outside Tern, and for non-http URLs such as editor links, it falls back to the OS opener:

```json
{
  "open": [
    "sh",
    "/Users/you/Library/Application Support/Tern/plugins/soopgil/bin/soopgil-tern-open"
  ]
}
```

`tern plugin dir` prints the plugins folder on other platforms.

## Development

```bash
bun run dev             # Vite dev client + API server with HMR
bun run check           # Biome lint + tsc type check
bun test                # run test suite
```

## Release

Bump `version` in `package.json`, merge, then push a `v<version>` tag. The Release workflow builds the four platform tarballs and matching Homebrew bottles, publishes a GitHub Release, and updates `Formula/soopgil.rb` in [leokang94/homebrew-tap](https://github.com/leokang94/homebrew-tap) using the `TAP_DEPLOY_KEY` secret (a write deploy key of that repo). Because the formula is bottled, `brew install` pours the prebuilt binary and never runs Homebrew's source-build checks (Xcode version etc.).
