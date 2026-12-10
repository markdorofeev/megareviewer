# Stage 99: A point's bar beside the code, joined to its card

**Status:** Done (branch `claude/bar-joins-card-3d9a56`; screenshots and `pnpm e2e` once at the end, passing)
**Reversed in part by:** [stage 100](100-current-point-rail.md)
**Depends on:** 97
**Owns:** a code row's gutter in `web/src/review/diff/diff-line.tsx`, what `hunk-card.tsx` passes it, `CODE_INSET` and `POINT_INSET`, the bar of a finding's card and of its folded line in `web/src/pages/review/PointCard.tsx`, the step's and the flag's plumbing in `ReviewPage.tsx`, `HunkView.tsx` and the design-system demos, the bar's contrast pairs, their tests and the design-system screenshots; `docs/architecture/ui-points.md` (the mark), `ui-layouts.md` (a step's lines) and `ui-design-system.md` (the line's number)

## Read first

- [Stage 97](97-marks-lane.md) and its notes: what this stage takes back.
- `docs/architecture/ui-points.md`: how a point's lines are marked, and the bar at the row's edge that was rejected before.
- `web/src/review/diff/diff-line.tsx` at `5223e995^`, the row before the lane.

## Goal

Stage 97's lane was rejected in the real app. Unified, an added line's old number is blank, so the lane's bar and glyph sat a blank column and a number away from the code and read as the file tree's edge; the finding's amber was drawn twice, the lane's bar and the card's, at two places across with white space between; and the glyph said again the severity the card right under the line names. The range of lines stays, since nothing else says which lines a finding rests on, drawn as a bar beside the code that runs on into the card's.

## Decisions

This stage writes them into `docs/architecture/ui-points.md`, `ui-layouts.md` and `ui-design-system.md`, with the alternatives.

- **No lane.** The row is as wide as before stage 97: its numbers, the marker column and the code.
- **The number cell is 50 px, with 12 px on its code side,** on every line, marked or not, so a number doesn't move when its line is marked: 9 px between the digits and the bar. At 48 px with 8 px it was 5 px, and in dark the number read as attached to the bar. Five digits fit (37.5 px); the add-a-comment plus beside the digits fits up to three, so it shows up to line 999 and the fill alone says it from 1,000, where it was 10,000. Growing the cell to 54 px to keep the plus on four digits was the alternative: 8 px more code indent unified for files over 999 lines.
- **A 3 px bar on the number's code side,** between the number beside the code and the `+` and `−` column, on every line a point or the tour step rests on: `finding` for a finding of any severity, `muted-foreground` for a mismatch and a step. No tint, no colored digits. Side by side it's on the half the mark is on, the old one for a removed line. `data-point-mark` is on the number cell, and the landing draws the bar down the lines as before.
- **No glyph and no step number on a row.** The card under the line names the severity; the "Tour step N" strip names the step.
- **The bar is the card's left edge.** A card under its lines starts at the lines' bar (`POINT_INSET`): 97 px unified, 47 px in the old half and 50% + 47 px side by side. Its bar replaces its left border, flush with its edge, and runs from the line above through the 8 px gap and over the card's top and bottom borders, so it's one straight stroke from the first line to the card's bottom. Side by side, what's under a new-side line is in the new half.
- **Corners: both left square, both right rounded.** The top-left is where the stroke enters, and the bottom-left is where it ends, flush with the bottom border rather than curving away; the right side keeps the card's 8 px radius, so it reads as a card hung from the stroke rather than a box clipped on both ends.
- **8 px between the last line and the card,** as under it. The card's top is on the card's own background, not the row's tint, so its rounded top-right corner leaves no notch, and a call's underline on the last line is clear of the card's border.
- **The same for the folded states under their lines:** the line a raised or commented point folds to, and a dismissed point's folded card, whose lines stay marked. Away from its lines, under a part's header or in the tour, a card keeps its bar inside its edge, and a raised point's folded line has no bar.
- **Threads and drafts keep their shell,** with their bar 7 px inside its edge, and start 7 px before the lines' bar (`CODE_INSET`) so their bars are on it. Hanging them too was the alternative: their lines carry no bar, so there's no stroke for them to hang from.
- **The current finding's ring** is inset on the card; on its left the bar covers it, so the two don't double.
- **The bar inside the card was the first version of this stage,** 7 px from its edge with the card glued to its last line: the card's border stood out to the left of the stroke, under the number; its rounded top-left corner curved away beside the stroke where the two met; its top corners left notches against the tinted row; a call's underline nearly touched its top border; and it touched the line above while it had a gap below.

## Definition of done

- [x] The lane, the flag and the step's circle are gone from `web/src`, with the `flag`, `flags`, `flagsOf`, `stepNumber` and `PointLine.step` props.
- [x] Unit tests: a marked line has the bar on its number's code side and no tint or colored digits; every line of the range has it; no row renders a flag or a step number; in `split-old` it's on the old half; what's under a new-side line side by side takes the new half's inset.
- [x] `e2e/review.spec.ts` measures the card's left edge and its bar at the lines' bar's x, the same width, and the card's bar starting where the last line ends, unified and side by side.
- [x] `PointCard.test.tsx`: under its lines a card, and its dismissed and raised folds, hang from the bar; away from them a card keeps its shape.
- [x] `diff-line.test.tsx`: the number cell is 50 px with 12 px on its code side, marked or not.
- [x] `pnpm check:contrast`: the bar on each row tint, the plain gutter and the card between a line and its card at 3:1 in the four themes; the lane's glyph, the step's circle and number, and the comment plus on the number tints that are gone are removed.
- [x] Seen in the browser with `web-mock` on `/pr/github/acme/shop/128`: the blocking finding with its ring, the multi-line minor finding, a raised point's and a dismissed point's folded lines, unified and side by side, light, dark and the color-blind diff.
- [x] `pnpm check` and `pnpm e2e` pass; design-system screenshots updated.

## Notes for later stages

- No point on a removed line in the `web-mock` fixture, so the old half side by side was checked by the unit test and the inset's arithmetic, not by eye.
- A thread on a line inside a finding's range has its bar on the same x as the finding's, in its own color, so the amber stroke changes color there.
- [Stage 100](100-current-point-rail.md) reverses the bar on every point's lines, the card hung from it, the shared inset at the bar, the new half's own inset and the 50 px number cell with the plus up to 999. The lane, the glyph and the step's number stay gone, and numbers stay neutral.
