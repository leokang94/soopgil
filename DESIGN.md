# soopgil design

## Discovery

- **Artifact**: a local developer tool, a git graph plus a changes/diff viewer with a review queue. It is a pro tool, so density is high and the interface is driven by keyboard first.
- **Audience**: the author and other senior engineers. They read Korean and English commit messages side by side and keep it open next to a terminal.
- **Primary job**: scan history fast, open a commit or range, read the diff, then queue review comments for an agent.
- **Adjectives**: calm, legible, grounded, precise, quietly specific.
- **Essence**: trail map, not dashboard.

## Aesthetic commitment

The name means "forest path". The graph is drawn as a hiking trail map. Each lane is a trail, and each commit is a painted **trail blaze**, the small upright rectangle painted on trees and rocks to mark a route. Two stacked blazes mark a junction, which is a merge. A blaze drawn only in outline is a trail not yet painted, which is the uncommitted working tree. Neutrals are tinted toward forest floor (dark) and survey-map paper (light). They avoid the default blue-grey of GitHub.

**Signature move**: blaze markers. Everything else stays quiet. There are no gradients and no decorative textures. Elevation appears only on overlays.

## Typography

- **Sans (UI, commit subjects, Hangul)**: SUIT Variable (`@sun-typeface/suit`, OFL). A Korean-first grotesk with clean Latin, so mixed-language subjects share one rhythm.
- **Mono (hashes, refs, paths, diff)**: Commit Mono (`@fontsource/commit-mono`, OFL). It is neutral and has no programming ligatures. Hangul falls back to the sans.
- **Scale**: major second (1.125) from a 13px base. Tokens: `--fs-1` 11.5, `--fs-2` 13, `--fs-3` 14.5, `--fs-4` 16.5.
- **Numerals**: counts, dates and line numbers use `font-variant-numeric: tabular-nums`.
- **Case**: sentence case everywhere. Labels are never all caps.

## Color (OKLCH, `src/client/theme.css` is the source of truth)

| Role                  | Dark                           | Light                       |
| --------------------- | ------------------------------ | --------------------------- |
| bg                    | `0.185 0.012 160` forest floor | `0.982 0.004 140` map paper |
| surface               | `0.215 0.013 160`              | `0.958 0.007 140`           |
| surface-2             | `0.255 0.014 160`              | `0.930 0.009 140`           |
| border                | `0.310 0.014 160`              | `0.870 0.010 145`           |
| fg                    | `0.930 0.008 110`              | `0.250 0.020 160`           |
| muted                 | `0.700 0.014 140`              | `0.460 0.018 150`           |
| faint                 | `0.550 0.014 150`              | `0.600 0.014 150`           |
| accent (blaze orange) | `0.760 0.160 60`               | `0.600 0.170 50`            |
| add / del / warn      | green 145 / red 25 / ochre 85  | same hues, darker           |

**Lanes** are the trail paints: vermilion, yellow, ultramarine, leaf, plum, teal, birch and moss, exposed as `--lane-0` … `--lane-7`. The accent is reserved for focus rings, the primary action and the HEAD chip. It is never used as a lane colour.

Theme follows `prefers-color-scheme`. Dark is designed, not inverted. Surfaces step up in lightness and accents are desaturated slightly.

## Tokens

- **Spacing**: 4px base (`--sp-1` 4 … `--sp-6` 24). Spacing is tight inside a row and generous between panes.
- **Radius**: two values only. `--r-1` 3px for chips, inputs and buttons. `--r-2` 6px for overlays and toasts.
- **Shadow**: one soft elevation (`--shadow-overlay`), used only on overlays and toasts. Bordered elements carry no shadow.
- **Motion**: 120ms ease-out, used only for overlays opening. Nothing moves under `prefers-reduced-motion`.

## Craft decisions

- **Graph rows**: 28px tall. The order is blaze, subject, then ref chips, with muted author, tabular relative date and faint mono hash on the right. Hover uses `surface`. The keyboard cursor and selection use `surface-2` plus a 1px inset accent outline when the row has focus. Search hits use a warm highlight.
- **Ref chips**: mono at `--fs-1`, 3px radius.
  - `HEAD` is filled with the accent.
  - Local branches are outlined in their lane colour.
  - Remotes are muted.
  - Tags carry a leading `#` glyph.
- **Branches picker**: a plain popover, not a TUI.
  - A filter field with a magnifier, then an All / Focus segmented control, then `Local` and `Remote` groups of checkbox rows.
  - Cancel and Apply sit in the footer, with small `kbd` hints beside them.
- **Changes**:
  - **File list**: a status letter (A/M/D/R) in its semantic colour, so meaning never rides on colour alone. The directory is muted and the basename is fg. Directories truncate from the left so the basename always shows.
  - **Tree / Flat**: a segmented toggle. Tree nests files under collapsible directories and merges single-child chains GitHub-style (`src/server`). The default comes from config `files`.
  - **Diff**: add/del tinted backgrounds via `color-mix`. Hunk headers are a muted band. Line numbers are faint tabular mono.
  - **Split**: each half clips and scrolls horizontally on its own, with a scrollbar under each half. The gutter stays put.
  - **Syntax**: the Geist Mono Highlight colour font (`src/client/fonts/`, OFL + MIT) colours code with no tokenizer. Its palette is overridden with the trail paints through `@font-palette-values`. Highlighting is approximate and line-local. Hangul falls back to the sans in plain fg.
  - **Review threads** follow GitHub's pattern:
    - Hovering a line shows an accent `+` over the gutter. Click it for one line, or drag it across lines for a range.
    - The composer opens directly under the last selected line. Added comments stay there as cards with Edit and Delete.
    - Keyboard selections get a small Comment / Clear pill instead.
- **Controls**:
  - Buttons are ranked, not colour-coded: `.btn` is quiet ghost and `.btn-primary` is accent fill (Send).
  - Native `select` keeps its semantics but is restyled.
  - All targets are at least 24px tall.
  - Focus is a visible 2px accent ring (`:focus-visible`).

## Slop audit

- **Clean**: no Inter or system-ui primary, no indigo, no gradients, no glass, no all-caps labels, no uniform card grid.
- **Watched risk**: a single bright accent on dark. It is mitigated because the accent stays rare and the lanes carry the colour.

## Changelog

- 2026-12-20: initial system (trail map, blaze markers, SUIT + Commit Mono, OKLCH dual theme).
- 2026-12-22: GUI branch picker, files tree, independent split scroll, inline review threads; Shiki replaced by Geist Mono Highlight.
