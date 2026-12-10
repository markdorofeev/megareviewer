# Stage 99: A point's bar beside the code, joined to its card

**Status:** Done (branch `claude/bar-joins-card-3d9a56`; screenshots and `pnpm e2e` once at the end, passing)
**Depends on:** 97
**Owns:** a code row's gutter in `web/src/review/diff/diff-line.tsx`, what `hunk-card.tsx` passes it and `CODE_INSET`, the bar of a finding's card and of its folded line in `web/src/pages/review/PointCard.tsx`, the step's and the flag's plumbing in `ReviewPage.tsx`, `HunkView.tsx` and the design-system demos, the bar's contrast pairs, their tests and the design-system screenshots; `docs/architecture/ui-points.md` (the mark), `ui-layouts.md` (a step's lines) and `ui-design-system.md` (the line's number)

## Read first

- [Stage 97](97-marks-lane.md) and its notes: what this stage takes back.
- `docs/architecture/ui-points.md`: how a point's lines are marked, and the bar at the row's edge that was rejected before.
- `web/src/review/diff/diff-line.tsx` at `5223e995^`, the row before the lane.

## Goal

Stage 97's lane was rejected in the real app. Unified, an added line's old number is blank, so the lane's bar and glyph sat a blank column and a number away from the code and read as the file tree's edge; the finding's amber was drawn twice, the lane's bar and the card's, at two places across with white space between; and the glyph said again the severity the card right under the line names. The range of lines stays, since nothing else says which lines a finding rests on, drawn as a bar beside the code that runs on into the card's.

## Decisions

This stage writes them into `docs/architecture/ui-points.md`, `ui-layouts.md` and `ui-design-system.md`, with the alternatives.

- **No lane.** The row is as wide as before stage 97: its numbers, the marker column and the code.
- **A 3 px bar on the number's code side,** between the number beside the code and the `+` and `−` column, on every line a point or the tour step rests on: `finding` for a finding of any severity, `muted-foreground` for a mismatch and a step. No tint, no colored digits. Side by side it's on the half the mark is on, the old one for a removed line. `data-point-mark` is on the number cell, and the landing draws the bar down the lines as before.
- **No glyph and no step number on a row.** The card under the line names the severity; the "Tour step N" strip names the step.
- **The card's bar continues the lines'.** What's under a line starts 10 px before the bar's end, so a card's bar, 7 px inside its edge, has the lines' bar's x and width: 86 px unified, 38 px in the old half and 50% + 38 px side by side. Threads and drafts share that inset, so their own bars are on the same line. Side by side, what's under a new-side line is in the new half.
- **The card sits right under its last line,** and its bar starts at its top when it's under its lines, so the only gap is the card's 1 px border. The line a raised or commented point folds to has a bar of its own there, which meets the line's with no gap.

## Definition of done

- [x] The lane, the flag and the step's circle are gone from `web/src`, with the `flag`, `flags`, `flagsOf`, `stepNumber` and `PointLine.step` props.
- [x] Unit tests: a marked line has the bar on its number's code side and no tint or colored digits; every line of the range has it; no row renders a flag or a step number; in `split-old` it's on the old half; what's under a new-side line side by side takes the new half's inset.
- [x] `e2e/review.spec.ts` measures the card's bar and the lines' bar at the same x and width, 1 px apart, unified and side by side.
- [x] `pnpm check:contrast`: the bar on each row tint, the plain gutter and beside a folded point at 3:1 in the four themes; the lane's glyph, the step's circle and number, and the comment plus on the number tints that are gone are removed.
- [x] Seen in the browser with `web-mock` on `/pr/github/acme/shop/128`: the blocking finding, the multi-line minor finding, a raised point's folded line, unified and side by side, light, dark and the color-blind diff.
- [x] `pnpm check` and `pnpm e2e` pass; design-system screenshots updated.

## Notes for later stages

- No point on a removed line in the `web-mock` fixture, so the old half side by side was checked by the unit test and the inset's arithmetic, not by eye.
- A dismissed point still marks its lines, and its folded line under them has no bar, so the stroke stops at the line. The brief named only the card and the raised or commented fold.
- A thread on a line inside a finding's range has its bar on the same x as the finding's, in its own color, so the amber stroke changes color there.
