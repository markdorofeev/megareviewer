# Stage 86: Findings as they're written

**Status:** Done on `claude/ai-review-performance-ideas-dc16b0` (`5832c42`, `1080f04`, `15cb7c6`, `2d20ea2`, `fe67d8f`, `61e4652`, the import fix after it, and the commit that marks it done). `pnpm check`: 233 test files, 4,706 passed, 6 skipped, no dependency violations. `pnpm e2e`: 97 passed.
**Depends on:** 83, 84, 85
**Owns:** the partial answer in `PassOptions` and the transports that have one (`src/adapters/model/claude/`); reading complete items out of a partial answer, in `src/domain/review/`; the progress event in `src/application/events/`, `src/adapters/http/` and `contracts/`; the bar's running state in `web/src/pages/review/ClaudeElement.tsx`; this stage's text in DESIGN.md and ARCHITECTURE.md

## Read first

- [The slice in the plan README](README.md#twenty-first-slice-a-faster-ai-review).
- DESIGN.md and ARCHITECTURE.md on the wait: nothing lands until the run has ended, so the code doesn't move twice. This stage keeps that.
- Stage 84's notes: what partial stream events look like on Claude Code.
- `src/application/events/analysis-events.ts` and the events route.

## Goal

While the findings pass writes its answer, the bar says how many findings there are so far and what they are. The cards still land once, at the run's end. Thinking comes first, so this fills only the last part of the wait: on the stored runs an answer is about 1,500 of a pass's 3,700 to 35,000 output tokens.

## Decisions

This stage writes them into DESIGN.md and ARCHITECTURE.md, each with its alternatives.

- **A transport that streams hands on the answer's text so far:** `PassOptions.onPartial`. On Claude Code it's the StructuredOutput call's input as its partial events deliver it, on the API the answer's text. Codex and opencode give nothing until the answer is whole, and the bar there is what it is today.
- **Only whole findings count.** A pure function in the domain reads, from a partial answer, the elements of `answer.findings` that are closed, with a small scanner and no dependency; each is parsed as a draft is. A finding a Don't flag preference left out isn't counted, which is why a complete title isn't enough: its mark comes after. A partial answer that isn't JSON yet gives none.
- **Progress is an event with the list so far,** each finding's title, type and severity, sent when the list grows and never stored: it's the model's words before megareviewer checked them, and a finding in it can still be dropped. The runner keeps the latest per analysis in memory and gives it to a page that starts following mid-run. A retry of the pass sends an empty list. Putting it on the analysis was the alternative: a write and a read of the whole analysis per finding, 1.7 MB on graal #15134, for something that's gone seconds later.
- **The bar's running label counts them,** "Reviewing · 3 findings so far", and opens a popover of them in the answer's order, each with its severity's glyph and word, as text, under one line saying they're as written and not checked yet. Nothing in it goes anywhere: there's no card to go to. Before the first one the label is today's. The pager's own count still rolls up from zero at the landing.
- **No announcement per finding.** A screen reader hears the run's start and its end, as now; the label's text is there to be read.
- **Refs are mended in a title before it's sent,** as in a landed finding, so a `p1` or `g2` never shows.

## Definition of done

- [x] The scanner: closed elements only, across chunk boundaries inside strings, escapes and nested arrays; a fuzz test cuts a real answer at every byte and never gets a finding that isn't in the whole answer.
- [x] A run through Claude Code and through the API emits progress as findings close; through Codex and opencode, none. The fake model can deliver an answer in pieces.
- [x] A page opened mid-run shows the current list; a retry empties it; the landing is what it was.
- [x] The label and popover in light, dark and the color-blind palette, in the design-system page; the bar doesn't wrap at 1024 px and below 640 px keeps the count alone.
- [x] The contract's change is in `contracts/` (which has no version number: see the notes), and the fake server sends the event in one e2e spec.
- [x] `pnpm check` and the e2e suite pass.

## Out of scope

- Progress for the intent and the steps pass.
- Showing the model's thinking.

## Notes for later stages

### What was measured

- **The spike** (`evals/spikes/partial-answer/RESULTS.md`), two findings calls on small-feature through Claude Code 2.1.303 on Sonnet 5.5: as megareviewer ran it, the StructuredOutput call's input came whole, its 198 chunks within the last 24 ms of a 3.3 s answer, so there was nothing to show while it was written. With `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1` it came in 103 chunks over 3.5 s, and the three findings closed at 8.07, 9.28 and 10.21 s against a result at 10.34 s.
- **Two live runs on delphi-code #2**, Sonnet 5.5 through Claude Code with the variable on, from the page: each found one finding, and the bar said "1 finding so far" 0.1 s before the findings' stage ended (by the event stream, 48.09 s against 48.21 s, and 51.66 s against 51.78 s). The findings calls took 46.4 and 49.7 s, 5,889 and 6,157 output tokens, 3 turns each, harness reads among them, and no refusal. Of the steps calls, one in the second run was refused by Claude Code's validator, a step with no excerpts, which stage 83's path stopped and took, and megareviewer's checks then retried; the others had none. On this PR the findings pass thinks for most of its time and writes little, so the stage gains almost nothing there.

### Where the code differs from this doc

- **Claude Code needs a setting to stream.** The doc assumed the StructuredOutput input arrived as it's written; it arrives whole unless `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING` is set, which adds `eager_input_streaming` to the tool definition sent to the API. The passes set it (`STREAMED_ANSWER_ENV`, one value and one test, so turning it off is one change), the one-calls don't. It's a request change no eval has measured; the coordinator chose to build on it and ask the user about an eval run. The fingerprints hash the request's environment too, so they moved, and `CLAUDE_CODE_PROMPT_VERSION` went from 21 to 22. `RunCommandOptions.env` adds to a run's environment for it.
- **The latest list is kept by the events module** (`latestProgress`), not the runner: the route reads it when a stream opens, and it's dropped when the findings' stage ends or the run's `done` is sent.
- **The contracts have no version number.** The change is additive: a new `progress` event that a client not listening for it ignores. It's in stage 02's change log.
- **The fake model always delivers its answer in pieces** when given `onPartial`, 48 characters more at a time, and can hold a pass once its answer is written (`hold(pass)`); the fake server's `/__fake/hold-findings` and `/__fake/release-findings` use it, which a scenario's replay can't.
- **The bar's label is the running split's main button,** enabled while it has findings to open, with the model menu beside it still disabled; its accessible name is "Reviewing · 3 findings so far, show them". The screen reader's status line still says only the passes.
- **Each title is mended with the run's refs,** as the doc said, through `findingsSoFar`, from the same names a landed finding's are.

### Still open in this slice

- **An eval run with fine-grained tool streaming on**, so its answers' validity and the passes' turns and refusals can be compared with stage 84's report. Until then two live runs are all there is: no refusal in the findings calls, one schema refusal in a steps call.
- **The API transport's streaming is tested on a replayed stream only;** no live API call was made in this stage.
- From stage 84: delphi-code #2's findings went from 0, 1 and 1 to 0, 0 and 0 across its live runs, which it left for the next live check; this stage's two found 1 and 1.
- From stage 85: the tour's arrival holding the top line is covered by a unit test only, since on the fake server's page nothing moves either way.
- From stage 83: a field that loses a constraint from the sent schema may need the `examples` annotation the mismatch field got, to stay byte for byte what it was.
- Outside these stages but in their docs: the Overview's data flow has no design-system example and no e2e spec yet (ARCHITECTURE.md, "The overview as the data flow").
