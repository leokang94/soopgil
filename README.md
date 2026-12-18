# soopgil

숲길 (soopgil, "forest path") — a local, browser-based git graph + changes viewer with review-to-agent support.

## What it is

soopgil starts a localhost server bound to your git repository and opens the UI in your browser. It replaces two older tools: `gg` (Go TUI git graph) and the herdr-app `my-git-graph` / `my-git-changes` mods.

Branch selection is per worktree in `.git-graph/selection.json` and is fully compatible with gg.

## Install

```bash
bun install
bun run build        # produces dist/soopgil
cp dist/soopgil ~/bin/soopgil   # or any directory on $PATH
```

## Usage

```bash
soopgil [path]          # open the graph for the repo at path (default: cwd)
soopgil show <rev>      # open changes for one commit
soopgil diff <a>..<b>   # open a range comparison
soopgil status          # open working tree changes

# Flags
--no-open               # print the URL instead of opening a browser
--port <n>              # use a specific port (default: random)
```

One server per user; a second `soopgil` invocation reuses the running server.

## Development

```bash
bun run dev             # Vite dev client + API server with HMR
bun run check           # Biome lint + tsc type check
bun test                # run test suite
```
