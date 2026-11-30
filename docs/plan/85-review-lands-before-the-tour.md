# Stage 85: The review lands before the tour

**Status:** Done on `claude/ai-review-performance-ideas-dc16b0` (`2c0335c`, `a5b22ca`, `fc43d6e`, `a54576c`, `9e4c6f4`, and the commit that marks it done). `pnpm check`: 232 test files, 4,674 passed, 6 skipped, no dependency violations. `pnpm e2e`: 96 passed.
**Depends on:** 84
**Owns:** the end of a run in `src/application/use-cases/run-pipeline.ts` (the tracker's `finishModel` and a write for the steps pass); `inProgress`, `following` and a predicate for the review's own passes in `src/domain/review/analysis.ts`; Remove AI review's refusal; the run's states in `web/src/pages/review/ReviewPage.tsx`, `ClaudeElement.tsx`, `LayoutSwitch.tsx`, `useLanding.ts` and `data-flow.ts`; the fake server's run in `e2e/`; this stage's text in DESIGN.md and ARCHITECTURE.md

## Read first

- [The slice in the plan README](README.md#twenty-first-slice-a-faster-ai-review).
- ARCHITECTURE.md, Guardrails, "The landing": a call of a run whose result arrives after the review has landed. This stage does the same for the tour.
- ARCHITECTURE.md, "Claude's run, the wait and the landing", and `useLanding.ts`, `useMarksHeld.ts`.
- `src/application/use-cases/run-pipeline.ts`: `modelStages` awaits the steps pass before `finishModel`.

## Goal

The review lands when the intent, the findings and their link call have ended. The tour and the data flow arrive when the steps pass does, without a second landing and without moving the code being read.

On the stored runs the steps pass, with its retry, ended before the findings every time (29 s against 50 s on analytics_backend #261), so today this saves nothing. It's what keeps the steps pass off the critical path as the findings get faster.

## Decisions

This stage writes them into DESIGN.md and ARCHITECTURE.md, each with its alternatives.

- **A run's end is the review's end.** `finishModel` is written when the two review passes and the link call have ended. The steps stage stays `running`, so the analysis is still followed and that end is announced as an update, as it is while the guardrail call runs; `done` comes when nothing of the run is left.
- **The steps pass writes its own end:** the steps, the data flow, its error, usage and calls, in one write that touches nothing the review wrote. Writes go through the tracker one at a time. A caller download that ends meanwhile still waits for the whole run, the steps pass included.
- **The guardrail call starts when the review ends,** not when the tour does.
- **The page's run is the review's passes.** What holds the analysis as it was (`useSettled`), plays the landing and counts the bar's passes is whether the intent or the findings are running, a predicate of its own in the domain; `inProgress` keeps its meaning, something still runs. The bar counts "1 of 2" with the tour or without.
- **The tour's place is kept while it's written.** From the landing the switch has its Tour button, disabled, focusable, with a spinner and "Claude is still writing the tour" as its tooltip and description. When the tour arrives it's enabled, with one polite announcement, "The tour is ready". When the pass fails or the change is too small for one, the button goes and the reason is where it is today. A button that appears on arrival was the alternative: the switch grows and moves the pager beside it.
- **The Overview says the flow is being written,** as it already does, and draws it in place when it arrives: the line above the directories promised it. Holding it until the reviewer leaves the Overview was the alternative, a flow that's there and not shown.
- **Nothing in the code layout changes when the tour arrives:** step chips and marks exist only in the Tour layout and on lines opened from it.
- **While the tour is written the run can't be removed or run again,** as while the guardrail call runs: the server refuses, and Re-run and Remove AI review are disabled, focusable and say why.

## Definition of done

- [x] With a fake model whose steps pass ends last: the review is complete and announced before it, the guardrail call starts before it, and `done` is sent once, after it.
- [x] With the steps pass ending first, or failing, or no tour asked for: what's stored and announced is what it is today.
- [x] A server stopped while only the steps pass runs fails only the tour at its next start.
- [x] On the page: the landing plays once, at the review's end; the tour's arrival moves no line of code (the top line is held, as for guardrail marks); the Tour button's three states are in the design-system page.
- [x] An e2e spec on a fake-server variant whose tour arrives after the landing. Don't add files to the small-feature fixture.
- [x] `pnpm check` and the e2e suite pass.

## Out of scope

- Showing anything of the tour before its pass has ended.

## Notes for later stages

### Where the code differs from this doc

- **The run's end is two chains.** `modelStages` runs the review (intent, findings and their link call, then `finishModel`, then the guardrail call) and the steps pass side by side, and `runModel` resolves when both have ended, with `Promise.allSettled`, so a crash of the review still waits for the tour and the run leaves the runner's map once. A crash in the steps pass is the tour's: `stepsError` with code `internal`, never `modelError`. `lastStage` is never `steps`, so a crash of the review can't mark a finished tour failed.
- **The tracker writes one change at a time with what it announces** (`inTurn`). The guardrail call and the steps pass now end apart, and without it two ends close together each found nothing left to follow and both sent `done`. The steps pass ends with `endStage`, which sends its stage's update and then `done` when nothing of the run is left; every other write announces as before. So with the steps pass ending first, failing, or not asked for, the events are what they were, which a test holds.
- **A removal right after `done` waits for the run to leave the map.** The two chains put more turns between the end's announcement and the run's `finally`, and Remove AI review asked at once was refused as "isn't complete yet" (eleven tests). `removeModelRun` now waits for a model run that has announced its end, as `runModel` already did, and `runModel`'s wait is a loop, so a run asked for during that removal still starts after it.
- **The Tour button while written is the Button primitive,** outline and `aria-pressed="false"`, drawn as the toggle: Base UI's `Toggle` sets `focusableWhenDisabled` to false, so a disabled toggle couldn't hold the focus its tooltip needs.
- **Re-run and Remove AI review are also disabled while the guardrail call runs,** saying so (`stillEnding` in `ClaudeElement.tsx`); the server already refused them then, and the doc named only the tour.
- **The header's status line counts two passes too** (`IntentLine.tsx`, not in this stage's list), so it doesn't say "2 of 3" beside the bar's "1 of 2". `runStages` went with the last use of it.
- **`data-flow.ts` needed no change:** the Overview draws the flow from the analysis shown and says why there's none from the live one, so it said "being written" and drew the flow in place already, which a page test now holds.
- **The fake server's late tour is a hold, not a PR.** `/__fake/hold-tour` and `/__fake/release-tour` hold receipts-tour's (#106) steps pass (`TourHold` in `src/cli/dev/receipts-tour.ts`), as `/__fake/hold-downloads` holds a download; no fixture was added, and `pnpm dev:fake` is as it was until something posts the hold.
- **The top line is held when the tour arrives** (`tourArrives` in `useMarksHeld.ts`), but on the fake server's page nothing moves either way: the brief's "Tour · 3 steps" link fits on its line at 800 and 1280 px, and the e2e spec passed with the hold turned off. It holds the code where the header wraps; the unit test holds the mechanism. The e2e spec first failed by 24 px because it measured while the landing's cards were still taking their size, not because of the tour: it now waits for the page's height to hold still.

### For stage 86

- The page's "the review is running" is `reviewInProgress` in the domain: the intent or the findings running or pending on a complete analysis. `useSettled`, `useLanding` and the bar's and header's counts read it, and the counts are `MODEL_STAGES`, two passes with the tour or without. A progress label for the findings belongs to that predicate's span.
- Every tracker write goes through `inTurn`. A write of partial findings or a progress event should use `save` or `setStage` too, so `done` stays the last end's alone; a stage that can be the run's last ends with `endStage`.
- The findings' stage still ends after the link call (stage 84), and the guardrail call starts at the review's end, before the tour's when the tour is slower.
