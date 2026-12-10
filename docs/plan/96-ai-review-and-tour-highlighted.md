# Stage 96: The AI review and the Tour are always highlighted

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end, passing)
**Depends on:** 92, 95
**Owns:** the AI review's control in every state (`web/src/pages/review/ClaudeElement.tsx`, `ModelMenu.tsx`, `RerunModel.tsx`), the Tour button (`LayoutSwitch.tsx`), the `ai` button variants in `web/src/ui/button.tsx`, the `ai-soft*` and `ai-quiet*` tokens and the tour's arrival in `web/src/styles/globals.css`, with their tests, contrast pairs and the design-system page's bar demos (`web/src/design-system/ReviewBarDemo.tsx`); the sentences on these controls in `docs/architecture/ui-review-page.md` and `docs/design/tour.md`

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color).
- `docs/architecture/ui-review-page.md`: the AI review's split button in each state, "Re-run is never urgent, so it's out of the bar", and "The accent is on this button only".
- `docs/design/tour.md`, "Tour is in the AI's tint", and [stage 92](92-tour-while-findings-are-written.md): the button while the tour is written, and its arrival.
- `docs/design/publishing.md`: "before that nothing in the bar is filled, so the findings' tint is the strongest thing on the row, as the AI's is before a run".

## Goal

The AI review and the tour are what megareviewer wants the reviewer to take, and they have to be highlighted in every state. Today the highlight is strongest before a run and nearly gone after it: Request AI review has a border at 6.3:1 against the bar (5.8:1 in dark), while "Reviewing", Try again and Re-run are on the card color with a border at 1.8:1 (2.2:1), and the Tour button is a tint at 1.1:1 with no border, dimmed while the tour is written.

## Decisions

This stage writes them into `docs/architecture/ui-review-page.md` and `docs/design/tour.md`, with the alternatives.

- **One treatment, and two owners.** The tint with the primary as its border and its label marks the AI review's control and the Tour button, in every state, and nothing else on the page. Stage 95 took the tint off everything else, which is what makes these two stand out.
- **The border carries the highlight.** The tint can't: deepened until the primary label on it drops to 4.5:1, it's still 1.2:1 against the bar. The border is the primary at full strength, 3:1 or more against the bar in both themes.
- **The AI review's control, state by state.** Before a run, Request AI review is as it is, with its accent: it's the strongest already. While a run is going, "Reviewing" has the tint and the full border, with its spinner. Try again and Re-analyze have the same. Re-run stays where it is, under the header's byline at its size: it moved out of the bar because it's never urgent, and this stage doesn't reverse that. It takes the tint and the full border there, where it's outlined today. Once a run is done the bar has no AI control: the findings' pager, in the finding's amber, is the AI review there.
- **The Tour button has the border too,** pressed or not, and while the tour is written it keeps the tint and the border at full strength with its spinner. It's still not pressable then.
- **`ai-strong` and `ai-quiet` are deleted,** with the tokens only they used. `ai` and `ai-invite` are the two that remain. A stronger tint for Re-analyze was a third level of one signal.
- **An AI hue of its own was rejected.** Violet, the only free candidate, is 7 from indigo in light and 2 under simulated deuteranopia. The AI's controls share indigo with the reviewer's marks and differ by form and place: a tinted box in the bar and the header against an outline, a rail or a solid fill.

## Definition of done

- [x] A test for each state of the AI review's control, running, failed, new commits and done, and for the Tour button ready, pressed and being written: each has the tint and the primary border. The class pins in `ReviewPage.test.tsx` are rewritten.
- [x] `ai-strong`, `ai-quiet` and their tokens are gone from `web/src`, the contrast script and the docs.
- [x] `scripts/check-contrast.mjs` has the border against the bar's and the header's backgrounds at 3:1 and the label on the tint at 4.5:1, in all four themes.
- [x] The design-system page's bar demos show every state; the tour's arrival still plays once, under 5 seconds, and not under reduced motion.
- [x] Seen in the browser against `pnpm dev:fake`, light and dark: before a run, during it with the tour being written, and after it.
- [x] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- Moving Re-run back to the bar, or any change to which control shows when.
- The accent on Request AI review.

## Notes for later stages

- The `ai` variant already had `border-primary`, so the change is which variant each state takes: Reviewing, Try again, Re-analyze, Re-run and a locked Request AI review are all `ai`; before a run it's `ai-invite`, as it was. `AiVariant` and `ModelMenu`'s `variant` are `"ai" | "ai-invite"` (plus `default` and `outline` for the menu).
- Tour's `AI_TINT` in `LayoutSwitch.tsx` adds `border border-primary`; the button that stands for it while the tour is written keeps full strength with `aria-disabled:opacity-100`. The pressed Tour is still told by the toggle's `ring-muted-foreground` ring outside the border.
- Deleted: `--ai-soft-bd`, `--ai-soft-bd-strong` and the `ai-quiet-hover`/`ai-quiet-active` mixes. The tour's arrival pulse (`@keyframes tour-arrive`) now rings out in `--primary` instead of `--ai-soft-bd-strong`; its timing tokens are unchanged, and `LayoutSwitch.test.tsx` still checks it ends under 5 s and is 0 under reduced motion.
- The sparkle beside "No AI review yet" lost its primary and takes the line's `muted-foreground`, as stage 95 decided for sparkles: the tint and border are the control's alone. Request AI review's own sparkle keeps the accent.
- `ai-soft-bg`, `ai-soft-hover` and `ai-soft-active` remain, read by the two controls and by the tour step's mark on a line number (`POINT_MARK.step`), which stage 97 moves.
- The fake run finishes in about a second, so "during a run" was seen on the design-system page's bar demos (Reviewing, the tour being written and its arrival), and before and after a run on `pnpm dev:fake`.
