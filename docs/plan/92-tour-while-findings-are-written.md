# Stage 92: The tour while the findings are written

**Status:** In progress (branch `claude/tour-findings-timings-abe8a8`)
**Depends on:** 85, 86
**Owns:** what the page shows of a run before its review lands, in `web/src/pages/review/ReviewPage.tsx`, `LayoutSwitch.tsx`, `useLayout.ts`, `useLanding.ts`, `useMarksHeld.ts`, `tour.ts` and `Understand.tsx`, with their tests; the tour's arrival in `web/src/styles/globals.css` and on the design-system page (`web/src/design-system/ReviewBarDemo.tsx`); a hold of the review's passes on the fake server in `src/cli/dev/`; `e2e/tour.spec.ts`; this stage's text in `docs/design/tour.md` and `docs/architecture/ui-review-page.md` or `ui-layouts.md`

## Read first

- [The slice in the plan README](README.md#twenty-first-slice-a-faster-ai-review), and [stage 85](85-review-lands-before-the-tour.md) with its notes: this stage takes up what it left out of scope.
- [docs/design/tour.md](../design/tour.md): the tour's decisions, among them "the tour as the first screen", rejected, and "the page still opens on the code".
- `docs/architecture/ui-review-page.md`, Claude's run, the wait and the landing; `docs/architecture/ui-layouts.md`, the Tour layout.
- `web/src/pages/review/ReviewPage.tsx`: `useSettled`, `tourSwitch`, `noTourOf`, `tourOf`, `useLayout`; `LayoutSwitch.tsx`; `useLanding.ts`; `useMarksHeld.ts`.
- `src/application/use-cases/run-pipeline.ts`, `modelStages`: the steps pass writes its own end and announces it. Nothing there changes.

## Goal

A reviewer who asked for an AI review reads the tour while the findings are written. When the steps pass ends during the run, the Tour button arrives in the switch, animated, and the page opens the tour by itself if the reviewer hasn't touched the page since asking.

On the stored runs at pipeline version 27, Sonnet 5.5 through Claude Code, the steps pass ended 5 to 10 seconds after it started and the findings 58 to 76 (delphi-code #2: 8.5 s and 57.8 s; pytorch #204577: 10.0 s and 76.0 s). The tour is in the store that early already, and the page holds it back with everything else until the review lands (`useSettled`), so the reviewer waits about a minute beside a tour that takes two to read.

## Decisions

This stage writes them into `docs/design/tour.md` and the architecture file, each with its alternatives.

- **The run is as it is.** The passes already run side by side and the steps pass already saves and announces its own end. Running the tour before the findings was the alternative: the findings would start 5 to 10 seconds later and the tour would arrive no sooner.
- **While the review runs, only the tour follows the live analysis.** The code, the tree, the receipt and the points stay as they were before the run. The tour's fields (`steps`, `dataFlow`, `stepsError` and the steps stage) are read from the live analysis once its steps pass has ended. Until then they're the held ones.
- **An early tour has no points.** Its steps show no chips and it has no findings outside the steps: the points on show are none, or on a re-run the last run's, which aren't this tour's. They come when the review lands.
- **The Tour button keeps its place from the run's start.** A run that asked for a tour shows the button as written, disabled with its spinner, as soon as the run starts, not from the landing, so the switch doesn't grow and move the pager when the tour arrives mid-run. If the pass ends without a tour, failed or the change too small, the button goes then, and the reason is where it is today.
- **The arrival is animated, once.** The spinner gives way to the route icon, the count of steps comes in, and the AI's tint crosses the button before the ring pulses out as it does today. One sequence, built from the motion tokens, none under reduced motion, under 5 seconds in all (WCAG 2.2.2), only on a page that saw the tour written, and it doesn't change the bar's width beyond what the count adds today. A pulse that goes on until the reviewer takes the tour was the alternative: it moves for the whole of the findings' minute beside code being read. The sequence is on the design-system page with a way to replay it.
- **The page opens the tour by itself when it's untouched.** When the tour arrives while the review runs, on the page the review was asked for from, and nothing was pressed, typed, scrolled or touched there since the request, the page shows the Tour layout at its first step, on a new history entry so Back is the code. Moving the pointer isn't touching. Anything else, a scroll, a key, a click, an open editor or dialog, and the page stays where it is and only the button arrives. A page opened or reloaded mid-run never opens the tour by itself: the page still opens on the code. Opening it always was the alternative: it takes the code from a reviewer reading it ten seconds after the click. This narrows "the tour as the first screen" in `docs/design/tour.md`, which stays rejected for a page that's opened: here the reviewer asked for Claude's reading and is waiting for it.
- **An automatic opening isn't the reviewer's choice of layout.** It isn't stored as `review-layout`, so the next PR opens as the last one the reviewer chose did.
- **The opening is seen as the page's doing.** The Tour layout comes in with a short transition of its own, from the motion tokens and none under reduced motion, where a press of the switch has what it has today. Focus goes where a press of the switch would put it, and "The tour is ready" is said once, as now.
- **The review lands in the tour without moving it.** If the reviewer is in the Tour layout when the review lands, the chips come onto the steps and their sentences, the findings outside the steps come after the last step, and the step being read stays where it is in the window. The bar, the header and the document's title follow the landing as today. Going to the code afterwards shows it at rest with its points; find what `useLanding` does today when the layout isn't the code, keep it if that's this, and write down what it is.
- **A re-run keeps the old tour until the new one arrives,** as it keeps the old findings until the landing, then shows the new one without points. A reviewer in the Tour layout then stays in it, on the step with the same number or the last.
- **The Overview's data flow arrives with the tour,** during the run too, drawn in place as it is after the landing.
- **Open in code works from an early tour:** the code is the held one, without the run's points, and the landing there is today's.
- **No new text, no new key, no setting.** The button's tooltip, description and announcement are today's. With the Tour switch off nothing changes.

## Definition of done

- [ ] A page test, review running and the live analysis's steps pass ended: the switch has Tour with its count, enabled, the tour has its steps and no chips, and the code and its points are as before the run.
- [ ] From the run's start, with a tour asked for, the button is there as written; without one, or with the Tour switch off, the switch is today's.
- [ ] Untouched page: the layout is the tour when it arrives, Back shows the code, and `review-layout` in storage is unchanged.
- [ ] After a scroll, a key press or a click since the request, each tested: the layout stays and the button is ready. A page that opens on a run in progress never opens the tour by itself.
- [ ] The review landing while the Tour layout is shown: chips and the findings outside the steps appear, and the step at the top of the window is where it was.
- [ ] A re-run: the old tour until the new one arrives, then the new one without the old run's points.
- [ ] The steps pass failing or the change too small mid-run: the button goes and the reason shows where it does today.
- [ ] The arrival plays once, under 5 seconds, and not under reduced motion; the design-system page shows it and its snapshot is updated.
- [ ] An e2e spec on the fake server with the review's passes held (a hold as `/__fake/hold-tour` is, no new fixture files): the tour opens by itself on an untouched page and doesn't after a scroll, and the review lands afterwards in both.
- [ ] Seen in the browser against `pnpm dev:fake` with the hold: the arrival, the automatic opening and the landing in the tour, in light and dark.
- [ ] `pnpm check` and the e2e suite pass, with `pnpm check:contrast` if a token is added.

## Out of scope

- The steps as they're written, before the pass has ended and the server has checked them: about 5 seconds, for steps every stored answer needed mending in.
- Anything in the wait's own elements, the progress strip and the header's status line.
- A setting to turn the automatic opening off.
- A real model run: the fake server is enough to see it, and a real one is the reviewer's to spend.

## Notes for later stages
