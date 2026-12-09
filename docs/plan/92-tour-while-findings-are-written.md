# Stage 92: The tour while the findings are written

**Status:** Done on `claude/tour-findings-timings-abe8a8` (`2a405f68`, `33d6f88b`, `3f452afa`, `d9a3bc4f`, `45dfc8bd`, `ff946d86`, `d6705d63`, `cb3a9e51`, `f3dea9df`, main merged in at `598ec743`, and the commit that keeps the page for an open comment box), not merged. `pnpm check`: 280 test files, 5,426 passed, 39 skipped, no dependency violations. `pnpm e2e`: 113 passed.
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
- **A Re-run's tour arrives as a first run's.** Re-run takes the old run off before it starts the new one, so there's no old tour to keep: the old run goes at once, as it does today, and the new tour arrives while the review runs and opens by itself on a page untouched since the dialog's Re-run was pressed. Try again after a run that didn't finish is a request from the page too, and gets the same rule. Keeping the old tour, without its points, until the new one arrives was the alternative: it's new behaviour nobody asked for, beside old findings that are already gone.
- **The Overview's data flow arrives with the tour,** during the run too, drawn in place as it is after the landing.
- **Open in code works from an early tour:** the code is the held one, without the run's points, and the landing there is today's.
- **No new text, no new key, no setting.** The button's tooltip, description and announcement are today's. With the Tour switch off nothing changes.

## Definition of done

- [x] A page test, review running and the live analysis's steps pass ended: the switch has Tour with its count, enabled, the tour has its steps and no chips, and the code and its points are as before the run.
- [x] From the run's start, with a tour asked for, the button is there as written; without one, or with the Tour switch off, the switch is today's.
- [x] Untouched page: the layout is the tour when it arrives, Back shows the code, and `review-layout` in storage is unchanged.
- [x] After a scroll, a key press or a click since the request, each tested: the layout stays and the button is ready. A page that opens on a run in progress never opens the tour by itself.
- [x] The review landing while the Tour layout is shown: chips and the findings outside the steps appear, and the step at the top of the window is where it was.
- [x] A Re-run: the old run goes at once, and the new tour opens by itself on a page untouched since the dialog's Re-run; Try again's too.
- [x] The steps pass failing or the change too small mid-run: the button goes and the reason shows where it does today.
- [x] The arrival plays once, under 5 seconds, and not under reduced motion; the design-system page shows it, with a replay. No screenshot covers the bar's demos, so no baseline changed (see the notes).
- [x] An e2e spec on the fake server with the review's passes held (a hold as `/__fake/hold-tour` is, no new fixture files): the tour opens by itself on an untouched page and doesn't after a scroll, and the review lands afterwards in both.
- [x] Seen in the browser against `pnpm dev:fake` with the hold: the arrival, the automatic opening and the landing in the tour, in light and dark.
- [x] `pnpm check` and the e2e suite pass, with `pnpm check:contrast` if a token is added.

## Out of scope

- The steps as they're written, before the pass has ended and the server has checked them: about 5 seconds, for steps every stored answer needed mending in.
- Anything in the wait's own elements, the progress strip and the header's status line.
- A setting to turn the automatic opening off.
- A real model run: the fake server is enough to see it, and a real one is the reviewer's to spend.

## Notes for later stages

### Where the code differs from this doc

- **The doc's first re-run decision rested on a wrong premise,** that a re-run keeps the old findings until the landing, and so could keep the old tour too; it doesn't, and the decision above replaced it, with the coordinator's agreement. Re-run takes the run off first (`RerunModel`: DELETE, then POST) and starts the page afresh from an analysis with neither steps nor findings, and every run's start sets `steps` to null. So during a Re-run there's no old tour to keep, and a reviewer in the Tour layout goes to the code when it starts, as before this stage. The dialog's Re-run press is the request (`onRerun`, a prop `RerunModel` gained for it, outside this stage's list): the watch starts there and lives above the page's restart, in `ReviewPage`'s state, so nothing is stored and the contract doesn't change. "Try again" after a failed run doesn't start the page afresh, so the held analysis keeps whatever that run left; its tour, if any, isn't shown while the new one is written (the button is written), as before this stage.
- **No new hold on the fake server.** Stage 86's `/__fake/hold-findings` holds the fake model's findings pass on any PR, receipts-tour (#106) among them, so the review runs as long as it's held while the steps pass ends; with `/__fake/hold-tour` beside it the tour's arrival is timed too. Nothing in `src/cli/dev/` changed.
- **"At its first step" is the tour's top:** the steps' sentences, then step 1, where a press of the switch on a tour not read yet goes (`enterTour(0)`). The focus stays where it was, as after that press.
- **Re-run under the byline now comes with the landing's first painted frame** (`!landing.running`, as the header's intent), not in the render the landing measures. The e2e spec found it: the row it added moved the step being read 33 px on the fake server's tour, after the hold had noted where it was. It likely moved the code's top line at a landing too; that wasn't measured.
- **The tour's hold applies while the steps' top is in the window,** unlike the code's: chips can come in above the line there. In Chrome, scroll anchoring already keeps the line in place once the header's row is in the right render; the hold is for browsers without it.
- **`useMarksHeld` holds the code's top line when the steps stage changes to done or failed with the review's stages unchanged,** which covers the tour arriving while the review runs (the review's stages are the held ones then) as well as after the landing.
- **The pulse draws over Tailwind's ring and shadow** (`--tw-ring-shadow` and the others in the keyframes): a tour opened by itself is pressed as it arrives, and the pulse's `box-shadow` replaced the pressed ring for its second.
- **The arrival's design-system demo has no screenshot:** the bar's states are in the "components" section, which `design-system.spec.ts` doesn't capture. The baselines are unchanged; the demo's Replay the arrival plays it.
- **The page test for the early tour starts from an analysis with points,** the page having seen the run start on it without the removal between: that's the only way a run's held analysis has points (another tab's Re-run, its removal and start between two reads), and it's what "the code and its points are as before the run" can test.
- **An open comment box keeps the page where it is,** whenever it was opened: watching input since the request missed a comment half-written before it. The line comment's box is the page's own state (`openComment`); a thread's reply field is kept inside `ReviewThread`, so the page also looks for any `[data-slot=comment-field]` in the document when the tour arrives. Two page tests, one per box, each failing without its half of the rule. A dialog needs nothing: opening one is a press after the request.
- **Main's row of step titles (`79a4cb33`) came in by a merge** (`598ec743`). What this stage named of the old list was checked against it: the hold's area and selectors (`[aria-label="Tour steps"]`, a step's `h2`, a line, a card) are the row's too, and the sticky row is none of them, so the scan passes over it to what's under it; the severity counts, now in the row, are hidden in the measured render like the chips, so a row they make wrap is held too; `data-opened` is on the same root. "The chips come onto the steps and their sentences" became "onto the steps, the severities onto their titles in the row".
- **`docs/architecture/ui-points.md`** got one clause ("but the tour once its pass has ended"): its "Nothing else changes until the review has ended" was no longer true. It isn't in this stage's list.

### Still open

- **The fake server's findings all fall outside the steps,** so the e2e spec sees "Findings outside the steps" come in and the header's growth held, but no chip coming onto a step above the one read. The page test counts the chips on the steps after the landing, and `useLanding`'s unit test holds a step's sentence 40 px of chips above it; a real run is the reviewer's to spend.
- **Only Chrome was looked at.** In a browser without scroll anchoring the tour's hold does what Chrome's anchoring did on the fake server; that wasn't seen.
