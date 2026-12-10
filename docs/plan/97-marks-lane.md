# Stage 97: A marks lane beside neutral line numbers

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end, passing)
**Reversed in part by:** [stage 99](99-bar-joins-card.md)
**Depends on:** 94, 95
**Owns:** a code row's gutter in `web/src/review/diff/diff-line.tsx` and what `hunk-card.tsx` passes it, the suggestion's gutter in `web/src/review/thread/suggestion-diff.tsx` and `web/src/review/editor/suggestion-view.ts`, the `diff-add-gutter` and `diff-del-gutter` tokens, with their tests, the gutter's contrast pairs and the design-system page; `docs/architecture/ui-points.md` (the mark), `ui-design-system.md` (the line's number) and `ui-layouts.md` (a step's lines)

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color).
- `docs/architecture/ui-points.md`: "The lines a point rests on are marked on their number", and why a tint under the code was rejected.
- `docs/architecture/ui-design-system.md`: "A line's number keeps its line's green or red, where the design has grey: grey is 3.3:1 on our dark added gutter."
- `docs/architecture/ui-publishing.md`: why the add-a-comment plus is on the number and not in the marker column.
- `web/src/review/diff/diff-line.tsx`: `KIND`, `POINT_MARK`, `gutter`, `showsFlag`.

## Goal

A line's number cell carries five things today: the number, the diff's tint and digit color, a point's mark, a tour step's mark and the add-a-comment fill. This stage gives a code row three zones with one owner each. The background says what changed, a lane says what's attached to the line, and the text is syntax.

## Decisions

This stage writes them into `docs/architecture/ui-points.md` and `ui-design-system.md`, with the alternatives.

- **Line numbers are neutral on every line.** They're `diff-gutter-fg` on the row's own tint: the number cells take `diff-add-bg` and `diff-del-bg`, and the darker gutter tints go. On the row tints the neutral number is 4.6:1 or more in all four themes; on the dark added gutter it was 3.3:1, which is why the number was colored. Keeping the gutter tint and lightening the number was the alternative: one more grey, for a strip that says nothing the row doesn't. `+` and `−` in the marker column keep the diff's color: they're its second cue.
- **A lane at the row's left edge holds what's attached.** It's 20 px, before the numbers, on the row's tint. On every line a point rests on it has a 3 px bar; on the line the flag is on today it has the finding's glyph, ■ ▲ or ●, in the finding's color, or the mismatch's mark in grey. A tour step's lines have a neutral bar and, on the first, the step's number in a neutral circle. Where marks overlap, the first point's shows, as today.
- **The number cell is the number's.** A point no longer tints it, colors its digits or puts a rail on its edge, and the flag no longer hides from line 1,000.
- **The row is 20 px wider.** Taking the lane out of the number cells was the alternative: four digits and a mark don't fit in 48 px, which is why the flag hides today.
- **In split view the lane is on the half the mark is on today.**
- **Add a comment stays on the number,** with its fill on hover and focus. It shows only under the pointer, it's the reviewer's action, and a plus in a column beside the marker column would read as an added line's, the reason the docs record.
- **What a mark says to a screen reader, and `data-point-mark` and `data-point` for the tests and the landing, stay** on the elements that carry them or move to the lane with the mark.

## Definition of done

- [x] Unit tests: a marked line's number has no severity or primary class and no tint; the lane has the glyph on the flagged line and the bar on every line of the range; a step's first line has its number; line 1,000 and up shows the flag; in `split-old` the lane is on the old half. The class pins in `diff-line.test.tsx` are rewritten, not deleted.
- [x] `diff-add-gutter` and `diff-del-gutter` are deleted unless something outside a number cell still needs them; the contrast script has the neutral number on each row tint at 4.5:1 and the finding's glyph, the bar and the step's number on each row tint and on the plain gutter at 3:1, in all four themes.
- [x] `e2e/review.spec.ts`, `tour.spec.ts` and `preferences.spec.ts` pass with their `data-point-mark` checks, and the add-a-comment checks are untouched.
- [x] No horizontal scroll appears at the widths the review page is tested at that wasn't there before.
- [x] Design-system screenshots updated on macOS in the four combinations.
- [x] Seen in the browser against `pnpm dev:fake`: a blocking finding on a removed line, a tour step on an added line, and a draft on a marked line, in light, dark and both diffs, unified and split.
- [x] The slice's closing checks in the plan README, if this is the slice's last stage to land: stage 98 landed last, and its notes have them.
- [x] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- The landing's wash, which passes and is gone.
- Where a finding's card sits.
- The file tree.

## Notes for later stages

- The lane is the row's first child, `data-slot="marks-lane"`, 20 px (`w-5`), `aria-hidden`, on the row's tint (no background of its own). It carries `data-point-mark`, so the e2e and unit checks that count `[data-point-mark]` count lanes now; its `::before` is the 3 px bar, `right-0.5` so it stays off the row's left edge, which is the focus's and the open comment box's rail. `data-point` stays on the row. The flag (`data-slot="finding-flag"`) and the step's number (`data-slot="step-number"`) are inside the lane.
- The step's bar and circle are `muted-foreground`, not `input`: `input` is 2.5 to 3.0:1 on the row tints. So a mismatch's bar and a step's are one grey; the mismatch has the bug on its last line, the step its number on its first.
- The step's number reaches the lane through `PointLine.step`, set on the first of the step's lines by `ReviewPage.tsx`'s `pointLinesOf` and by the design-system's `TourDemo.tsx`: two small edits outside the files this stage owns, since that's where the step's lines are made.
- `hunk-card.tsx`'s `--code-inset` is 5 spacing units wider (34 unified, 22 side by side), so the cards under lines still line up with the code. `LineEnd` and `EmptyHalf` have the lane's spacer.
- The suggestion's `+` and `−` cells take the row tints (`diff-add-bg`, `diff-del-bg`) in place of the deleted gutter tints, in the diff's color.
- Not checked yet: widths below the review page's tested ones; the page itself showed no horizontal scroll at 1440 px in either diff view.
- [Stage 99](99-bar-joins-card.md) reverses the lane, the finding's glyph and the mismatch's bug on the line, the step's number in its circle and the 20 px wider row, with `--code-inset`'s 5 units; the point's bar is on the number's code side again, alone, and the card's bar continues it. Neutral numbers on the row's tint, the deleted gutter tints and add-a-comment on the number stay.
