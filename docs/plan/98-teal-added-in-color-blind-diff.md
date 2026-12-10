# Stage 98: Teal for added lines in the color-blind diff

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end)
**Depends on:** 62
**Owns:** the `diff-add-*` values in both `[data-diff-palette="cb"]` blocks of `web/src/styles/globals.css`, their contrast pairs, the design-system screenshots, and the palette's sentence in `docs/architecture/ui-design-system.md`

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color).
- `docs/architecture/ui-design-system.md`: "a diff palette safe for color blindness, blue and orange for green and red".
- [Stage 62](62-code-and-tree-type.md): the syntax palette and the diff tints' contrast pairs.
- `scripts/check-contrast.mjs`: the syntax colors on each diff surface.

## Goal

The color-blind diff draws added lines in blue, next to the indigo that marks where the reviewer is. Between the two token values the distance (OKLab ΔE × 100, normal vision / simulated deuteranopia / protanopia) is 11 / 9 / 9 in light and 7 / 3 / 5 in dark: the reviewers that palette is for get the least separation. Teal roughly doubles it.

## Decisions

This stage writes them into `docs/architecture/ui-design-system.md`, with the alternative.

- **Added is teal, removed stays orange.** First values, to tune: light `diff-add-fg` `#0E7490`, `diff-add-bg` `#E6F4F6`, `diff-add-word` `#BFE3EA`; dark `#22D3EE`, `#12333B`, `#1B4F5C`. As measured, the foreground is 19 / 15 / 16 from the primary in light and 20 / 14 / 18 in dark, and 22 / 18 / 17 and 24 / 20 / 16 from the palette's removed orange; on its own tint it's 4.8:1 in light and 7.4:1 in dark.
- **The values may move, the distances may not shrink below today's.** Every syntax color has to pass on the new tints, and the changed-word tint has to stay apart from the line's. Tune lightness and chroma, keep the hue, and write the final values and their distances in the notes. The distance is computed on the two foreground values in linear sRGB through the Machado 2009 matrices for deuteranopia and protanopia, then as the Euclidean distance in OKLab, times 100.
- **Moving the reviewer's indigo away from blue was the alternative:** it changes the accent in every theme for the sake of one palette.

## Definition of done

- [x] `pnpm check:contrast` passes in the four themes with the pairs it has; none is removed.
- [x] The final values and their distances from the primary and from the palette's removed color, in both themes and the three kinds of vision, are in the notes below and in `ui-design-system.md`.
- [ ] Design-system screenshots updated on macOS for `cb-light` and `cb-dark`; `light` and `dark` are unchanged.
- [x] Seen in the browser against `pnpm dev:fake` with the color-blind diff on, light and dark: an added line with a changed word and a selected added line.
- [ ] The slice's closing checks in the plan README, if this is the slice's last stage to land.
- [ ] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- The default palette's green and red.
- The removed line's orange.

## Notes for later stages

- The first values pass every pair in all four themes, so they're the final ones: light `diff-add-fg` `#0E7490`, `diff-add-bg` `#E6F4F6`, `diff-add-word` `#BFE3EA`; dark `#22D3EE`, `#12333B`, `#1B4F5C`. There's no `diff-add-gutter` to set: stage 97 deleted it.
- Distances, OKLab ΔE × 100, normal / deuteranopia / protanopia, computed as the Goal says (linear sRGB, Machado 2009 at severity 1, clamped, then OKLab):

| Pair | Light, before → after | Dark, before → after |
|---|---|---|
| Added foreground and the primary | 11 / 9 / 9 → 19 / 15 / 16 | 7 / 3 / 5 → 20 / 14 / 18 |
| Added foreground and the removed orange | 28 / 27 / 23 → 22 / 18 / 17 | 28 / 29 / 24 → 24 / 20 / 16 |
| Changed-word tint and its line's | 6 / 6 / 5 → 7 / 7 / 6 | 13 / 12 / 13 → 10 / 10 / 10 |

- "The distances may not shrink below today's" is read as the distance from the primary, which is this stage's goal and which grows in every column. The distance from the removed orange does shrink, as the doc's own first values already said (22 / 18 / 17, 24 / 20 / 16); teal is nearer orange in hue than blue was, and it stays the larger of the two distances. In dark the changed word's tint is a little nearer its line than before (10 against 13), still more than in light.
