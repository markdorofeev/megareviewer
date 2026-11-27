# Stage 85: The review lands before the tour

**Status:** In progress (on claude/ai-review-performance-ideas-dc16b0)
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

- [ ] With a fake model whose steps pass ends last: the review is complete and announced before it, the guardrail call starts before it, and `done` is sent once, after it.
- [ ] With the steps pass ending first, or failing, or no tour asked for: what's stored and announced is what it is today.
- [ ] A server stopped while only the steps pass runs fails only the tour at its next start.
- [ ] On the page: the landing plays once, at the review's end; the tour's arrival moves no line of code (the top line is held, as for guardrail marks); the Tour button's three states are in the design-system page.
- [ ] An e2e spec on a fake-server variant whose tour arrives after the landing. Don't add files to the small-feature fixture.
- [ ] `pnpm check` and the e2e suite pass.

## Out of scope

- Showing anything of the tour before its pass has ended.

## Notes for later stages
