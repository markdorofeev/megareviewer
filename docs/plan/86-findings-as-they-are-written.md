# Stage 86: Findings as they're written

**Status:** In progress (on claude/ai-review-performance-ideas-dc16b0)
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

- [ ] The scanner: closed elements only, across chunk boundaries inside strings, escapes and nested arrays; a fuzz test cuts a real answer at every byte and never gets a finding that isn't in the whole answer.
- [ ] A run through Claude Code and through the API emits progress as findings close; through Codex and opencode, none. The fake model can deliver an answer in pieces.
- [ ] A page opened mid-run shows the current list; a retry empties it; the landing is what it was.
- [ ] The label and popover in light, dark and the color-blind palette, in the design-system page; the bar doesn't wrap at 1024 px and below 640 px keeps the count alone.
- [ ] The contract's change is in `contracts/` with its version, and the fake server sends the event in one e2e spec.
- [ ] `pnpm check` and the e2e suite pass.

## Out of scope

- Progress for the intent and the steps pass.
- Showing the model's thinking.

## Notes for later stages
