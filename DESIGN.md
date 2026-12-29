# soopgil design

## Discovery

- **Artifact**: a local developer tool — git graph plus a changes/diff viewer with a review queue. Pro-density, keyboard-first.
- **Audience**: the author and senior engineers. They read Korean and English commits side by side, keep it open next to a terminal.
- **Primary job**: scan history fast, open a commit, read the diff, queue review comments for an agent.
- **Adjectives**: calm, legible, grounded, precise, quietly specific.
- **Essence**: dense graph client.

## Aesthetic commitment

The name means "forest path". The graph lanes are trails; the forest-green accent runs through selection, HEAD chip, and the primary lane. Neutrals stay tinted toward forest floor (dark) and sage paper (light) and avoid GitHub's default blue-grey.

**Signature move**: avatar nodes and ref connector lines. Each regular commit shows the author's avatar (circular, lane-color ring) as its node. A thin lane-color line connects the rightmost ref chip to the node center across the graph column, making authorship and refs a single visual unit. Merge commits use a small filled circle; the working-tree row uses a dashed outline circle.

Nothing else moves, glows, or gradients. Elevation appears only on overlays.

## Typography

- **Sans (UI, commit subjects, Hangul)**: SUIT Variable (`@sun-typeface/suit`, OFL). Korean-first grotesk, clean Latin.
- **Mono (hashes, refs, paths, diff)**: Commit Mono (`@fontsource/commit-mono`, OFL). Neutral, no ligatures. Hangul falls back to sans.
- **Scale**: major second (1.125) from a 13 px base. `--fs-1` 11.5 · `--fs-2` 13 · `--fs-3` 14.5 · `--fs-4` 16.5.
- **Numerals**: counts, dates, line numbers → `font-variant-numeric: tabular-nums`.
- **Case**: sentence case everywhere. No all-caps labels.

## Color (OKLCH, `src/client/theme.css` is the source of truth)

All tokens use `light-dark(lightValue, darkValue)`. `data-theme` selects the palette; `data-appearance` sets the mode via `color-scheme`. No token block is duplicated.

### Surface hierarchy

| Token           | Role                                            |
| --------------- | ----------------------------------------------- |
| `--header-band` | Deepest — app header + column header background |
| `--bg`          | Base content area background                    |
| `--surface`     | Hover rows, search bar, picker body             |
| `--surface-2`   | Selected/cursor row, raised buttons             |
| `--border`      | 1 px dividers                                   |

### Palettes

**Forest** (default) — forest-green accent, sage-paper light / dark forest floor. Dark surface steps are distinct enough to read panel hierarchy without lines.

| Role        | Dark value              | Light value       |
| ----------- | ----------------------- | ----------------- |
| header-band | `0.138 0.014 165`       | `0.945 0.008 145` |
| bg          | `0.168 0.012 160`       | `0.978 0.004 140` |
| surface     | `0.198 0.013 160`       | `0.958 0.007 140` |
| surface-2   | `0.242 0.014 160`       | `0.930 0.009 140` |
| accent      | `0.74 0.16 145` (green) | `0.58 0.17 145`   |

Lanes 0–7: green · vermilion · ultramarine · yellow · plum · teal · violet · moss.

**Contrast** — same forest hues, maximized contrast (fg ≥ 7:1 against bg). Near-black dark, near-white light. `--header-band` drops to `0.045` lightness in dark to create a sharp panel edge.

**Dracula** — dark: official Dracula Classic palette; light: official Alucard Classic. Purple accent. `--header-band` is one step darker than `--bg`. All hex values converted to `oklch()` — no hex in CSS.

### Code syntax

Geist Mono Highlight uses `@font-palette-values`. Six named palettes (`--forest-code-dark`, `--forest-code-light`, …) are declared; the active one is selected into `--code-palette` via `[data-theme]` + `[data-appearance]` + `@media (prefers-color-scheme)` rules.

## Tokens

| Token              | Value                                  |
| ------------------ | -------------------------------------- |
| `--sp-1 … --sp-6`  | 4 · 8 · 12 · 16 · 20 · 24 px           |
| `--r-1`            | 3 px — chips, inputs, buttons          |
| `--r-2`            | 6 px — overlays, toasts                |
| `--dur`            | 120 ms ease-out — overlays only        |
| `--shadow-overlay` | Soft elevation on overlays/toasts only |

## Craft decisions

### Graph layout

Rows are 28 px tall (36 px on coarse-pointer devices). The row is a flex line with six columns:

| Column         | Width                                    | Notes                              |
| -------------- | ---------------------------------------- | ---------------------------------- |
| Ref / Tag      | user-draggable, default 140 px           | right-aligned chips                |
| Graph          | user-draggable, min = lane-count × 16 px | SVG lanes + avatar overlay         |
| Commit message | flexible                                 | inline chips on narrow             |
| Author         | 100 px, hidden ≤ 440 px                  | muted                              |
| Date           | 65 px                                    | tabular 'Dec 28' or 'Dec 28, 2024' |
| SHA            | 68 px                                    | faint mono                         |

Column widths persist in `localStorage` (`soopgil.graphCols`).

### Nodes

- **Regular commit** (`●`): circular avatar (≈18 px diameter) with 2 px lane-color ring. If `authorAvatar` is unavailable or fails to load, an initials circle with a name-hash `--lane-N` background is shown instead.
- **Merge commit** (`◆`): small filled circle (r ≈ 4 px) in lane color.
- **Working tree**: dashed outline circle.

Lane lines are 2 px; bends use cubic bezier curves.

### Ref chips

Chips appear in the ref column, right-aligned, max 2 visible + `+N` overflow:

- **HEAD branch**: check icon, accent fill background.
- **Local branch**: branch icon, lane-color border. If the same-named remote exists, a globe icon (⊕) is appended inline.
- **Remote-only**: globe icon, faint dashed border.
- **Tag**: tag icon, warn color.

A 1 px lane-color horizontal line runs from the left edge of the graph column to the node center, connecting ref chips visually to the node.

### Search bar

Always visible between the app header and the graph column header. `placeholder` shows the current scope. `/` focuses the input from anywhere in the graph. `Tab` cycles scope (unified / branch / message); `Enter` commits; `Esc` clears and blurs. `n` / `N` navigate matches after commit; `Ctrl-Y` copies the matched value.

### Right detail panel

Slice C owns: selected commit's meta, changed files, file → diff expand. One pane that deepens on demand.

### Changes view

- **File list**: status letter (A/M/D/R) in semantic color; directory muted, basename fg; left-truncated paths.
- **Tree / Flat**: segmented toggle. Single-child chains merge.
- **Diff**: add/del tinted backgrounds via `color-mix`. Hunk headers muted band. Tabular line numbers.
- **Split**: each half clips/scrolls independently; falls back to unified below 720 px own width.
- **Syntax**: Geist Mono Highlight color font; palette overridden per theme via `@font-palette-values`.
- **Review threads**: `+` gutter button (always visible on coarse-pointer); composer opens under last selected line.

### Controls

Buttons ranked by importance: `.btn` ghost, `.btn-primary` accent fill. All targets ≥ 24 px (36 px on coarse pointer). Focus: 2 px accent ring (`:focus-visible`).

### Responsive layout

- ≤ 900 px viewport: graph and Changes shown one at a time.
- ≤ 440 px graph-pane container: ref column and author column hidden; inline ref chips appear before the subject.
- Split diff falls back to unified below 720 px; preference not overwritten.

## Slop audit

- **Clean**: no Inter or system-ui primary, no indigo, no gradients, no glass, no all-caps labels, no uniform card grid, no decorative textures.
- **Watched risk**: forest accent is green (not orange). Semantic `--add` is also green; they share hue but differ in lightness and chroma — verify they read as distinct in diff context.

## Changelog

- 2026-12-20: initial system (trail map, blaze markers, SUIT + Commit Mono, OKLCH dual theme).
- 2026-12-22: GUI branch picker, files tree, independent split scroll, inline review threads; Shiki replaced by Geist Mono Highlight.
- 2026-12-24: responsive layout, touch affordances (36 px coarse targets, gutter button always visible).
- 2026-12-24: three-palette theme system (forest / contrast / dracula+alucard); `light-dark()` token mechanism.
- 2026-12-29: GitKraken-style redesign — avatar nodes, ref column with icons, always-visible search bar, column headers with drag-to-resize, `--header-band` token, forest accent changed from orange to green.
