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

**Forest** (default) — trail-map greens and survey-paper cream. Identity: calm, grounded, forest floor dark / sage-paper light.

### Palettes

**Forest** (default) — forest-green accent, sage-paper light / dark forest floor. Dark surface steps are distinct enough to read panel hierarchy without lines.

**Contrast** — same forest hues, maximized contrast (fg ≥ 7:1 against bg). Near-black dark background, near-white light background. Accent and semantic colors are more saturated so meaning reads without color calibration.

Lanes 0–7: green · vermilion · ultramarine · yellow · plum · teal · violet · moss.

**Contrast** — same forest hues, maximized contrast (fg ≥ 7:1 against bg). Near-black dark, near-white light. `--header-band` drops to `0.045` lightness in dark to create a sharp panel edge.

**Dracula** — dark: official Dracula Classic palette; light: official Alucard Classic. Purple accent. `--header-band` is one step darker than `--bg`. All hex values converted to `oklch()` — no hex in CSS.

### Code syntax

Geist Mono Highlight uses `@font-palette-values`. Six named palettes (`--forest-code-dark`, `--forest-code-light`, …) are declared; the active one is selected into `--code-palette` via `[data-theme]` + `[data-appearance]` + `@media (prefers-color-scheme)` rules.

## Tokens

- **Spacing**: 4px base (`--sp-1` 4 … `--sp-6` 24). Spacing is tight inside a row and generous between panes.
- **Radius**: two values only. `--r-1` 3px for chips, inputs and buttons. `--r-2` 6px for overlays and toasts.
- **Shadow**: one soft elevation (`--shadow-overlay`), used only on overlays and toasts. Bordered elements carry no shadow.
- **Motion**: 120ms ease-out, used only for overlays opening. Nothing moves under `prefers-reduced-motion`.

## Craft decisions

### Graph layout

## Slop audit

- **Clean**: no Inter or system-ui primary, no indigo, no gradients, no glass, no all-caps labels, no uniform card grid, no decorative textures.
- **Watched risk**: forest accent is green (not orange). Semantic `--add` is also green; they share hue but differ in lightness and chroma — verify they read as distinct in diff context.

## Changelog

- 2026-12-20: initial system (trail map, blaze markers, SUIT + Commit Mono, OKLCH dual theme).
- 2026-12-22: GUI branch picker, files tree, independent split scroll, inline review threads; Shiki replaced by Geist Mono Highlight.
- 2026-12-24: responsive layout, touch affordances (36 px coarse targets, gutter button always visible).
- 2026-12-24: three-palette theme system (forest / contrast / dracula+alucard); `light-dark()` token mechanism.
- 2026-12-29: GitKraken-style redesign — avatar nodes, ref column with icons, always-visible search bar, column headers with drag-to-resize, `--header-band` token, forest accent changed from orange to green.
