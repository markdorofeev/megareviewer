# Stage 100: A point's lines show their rail only while it's current

**Status:** Done (branch `claude/bar-joins-card-3d9a56`; screenshots and `pnpm e2e` once at the end, passing)
**Reversed in part by:** [stage 101](101-no-marks-in-the-code.md)
**Depends on:** 99
**Owns:** a code row's gutter in `web/src/review/diff/diff-line.tsx`, `PointLine` and `CODE_INSET` in `hunk-card.tsx`, a finding's card and its folded lines in `web/src/pages/review/PointCard.tsx`, `pointLines` and the step's lines in `ReviewPage.tsx`, the landing's comment in `globals.css`, the rail's contrast pairs, their tests and the design-system screenshots; `docs/architecture/ui-points.md`, `ui-layouts.md` and `ui-design-system.md`

## Read first

- [Stage 99](99-bar-joins-card.md): what this stage takes back.
- `docs/architecture/ui-points.md`: how a point's lines are marked, and the bars at the row's edge that were rejected.

## Goal

Stage 99 drew a bar on every point's lines and joined it to the point's card, first inside the card and then as its edge. In the real app, in dark, on the current finding under lines 27 to 39: the card had a two-color frame, the indigo ring on three sides and the amber bar as the fourth, so it looked cut off on the left; it started under the line numbers, out of line with the code above and below it; and thirteen lines plus the card's height made one unbroken amber line, the loudest thing on the page. The bar belongs to the gutter and the card to the content, and joining them makes a hybrid either way. The card says where a point is; the range is needed only for the point being read.

## Decisions

This stage writes them into `docs/architecture/ui-points.md`, `ui-layouts.md` and `ui-design-system.md`, with the alternatives.

- **The card is where it was before stage 99:** where the code starts, 8 px under its line, rounded on all four corners, with its own short bar inside its left edge and the ring on all four sides when it's current. A raised, commented or dismissed point's folded line has no bar. Threads, drafts and the comment box share the inset; side by side everything under a line starts where the old half's code does, as before.
- **The number cell is 48 px with its old padding,** and the add-a-comment plus shows up to line 9,999. Stage 99's 50 px was room for a bar that was always there.
- **No rail on a point's lines by default.** The current point's lines, the one the pager is on and whose card has the ring, show a 3 px rail on the number's code side, `finding` or `muted-foreground`, on every line of its range, over another point's where they overlap. Side by side it's on the half the lines are on. It comes and goes with the ring, with no transition of its own. No hover or focus behaviour.
- **A tour step's lines keep their grey rail** while the map is open from that step, on every line of the step but the current point's. Before this stage a point that wasn't current kept the step's rail off the lines it shared with the step.
- **The landing keeps its wash and leaves nothing on the lines.** The rail's draw-down still applies to whatever has a rail, so a point that's current as it lands draws its rail down its lines, and no other point draws anything. The simplest rule consistent with "nothing left behind unless current": no new CSS, only the selector's meaning changes.
- **`data-point` stays on every point's rows,** for the landing's wash and the tests; `data-point-mark` is only on a number that shows the rail.
- **Rejected:** the bar joined to the card, inside it and as its edge, for the reasons in the goal; a bar on every point's lines at all times, since the card already says where a point is. Showing the range on hover was considered and left out at the user's word. The cost: a reviewer who scrolls without stepping to a finding doesn't see its range.

## Definition of done

- [x] Unit tests: no rail on a point that isn't current, which keeps `data-point`; the rail on every line of the current point's range, on its half side by side; a tour step's rail on all its lines, the ones a point that isn't current shares too; the plus up to 9,999; what's under a line at the code's inset.
- [x] `e2e/review.spec.ts`: before Start no rail and the card at the code's inset with no ring; after Start the rail on its line and the ring; after Next finding neither on it, and a rail elsewhere. `e2e/preferences.spec.ts` counts a point's rows, not rails.
- [x] `pnpm check:contrast`: the rail on each row tint and the plain gutter at 3:1 in the four themes; the bar's pair on the card is gone.
- [x] Seen in the browser with `web-mock` on `/pr/github/acme/shop/128`, dark unified and light side by side: before Start, after Start on the first finding, after Next finding.
- [x] `pnpm check` and `pnpm e2e` pass; design-system screenshots updated.

## Notes for later stages

- The design-system page's marked lines (`DomainComponents.tsx`) are all `current`, so it still shows the rail in each tone.
- [Stage 101](101-no-marks-in-the-code.md) takes away the current point's rail and the current card's ring. The card's place and shape, the 48 px number cell and the tour step's rail stay.
