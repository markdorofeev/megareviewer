# Stage 84: Findings beside the intent

**Status:** Done on `claude/ai-review-performance-ideas-dc16b0` (`8f99906`, `3e948ca`, `c693297`, `7ccfda3`, `1644d60`, and the commit that marks it done). `pnpm check`: 232 test files, 4,662 passed, 6 skipped, no dependency violations.
**Depends on:** 83
**Owns:** the order of the passes in `src/application/use-cases/run-pipeline.ts`; the findings pass's input in `model-passes.ts`, `src/application/ports/analysis-model.ts` and `src/adapters/model/shared/prompts/passes.ts`; the cache signal in `src/adapters/model/claude/claude-code-call.ts` and `claude-code-request.ts`; the link call in `src/adapters/model/shared/` and each transport's one-call runner; `ModelCallName`; the mismatch link's metric in `evals/`; `evals/spikes/cache-signal/`; this stage's text in DESIGN.md and ARCHITECTURE.md

## Read first

- [The slice in the plan README](README.md#twenty-first-slice-a-faster-ai-review).
- `src/application/use-cases/run-pipeline.ts`, `modelStages`: `cached`, `intentRun`, `findingsRun`.
- ARCHITECTURE.md, Model passes: why the passes don't all start at once (each wrote the PR to the cache, 2.5 times the cost), and why mismatches aren't matched to findings by hunk (description-contradicts on the evals).
- `src/adapters/model/shared/guardrail-call.ts` and `one-call.ts`: a call of a run that isn't a pass.

## Goal

The findings pass starts when the PR is in the prompt cache, not when the intent has answered. The intent's 5 to 17 seconds stop being a prefix of every run: the run takes the cache write and the findings, plus a short call when a finding might show a mismatch.

## Decisions

This stage writes them into DESIGN.md and ARCHITECTURE.md, each with its alternatives.

- **Claude Code says the PR is cached when the model's response starts, not when its first message is complete.** Passes run with `--include-partial-messages` (in 2.1.303, the oldest version megareviewer runs is to be checked), and the signal is the first `message_start` stream event, the event the API transport already goes by. Today it's the first complete assistant message, which comes as the thinking ends: about when the intent does, so the steps pass gains nothing from the signal there. The flag is no part of the prompt.
- **The findings pass starts at that signal, as the steps pass does,** and where a transport gives none (Codex, opencode) when the intent ends, as now.
- **The findings pass doesn't read the intent.** Its message loses `<earlier_results>`, its task the sentence about mismatches, and its draft the `mismatch` field. `Finding.mismatch` stays, set by the link below.
- **A link call says which finding shows which mismatch,** only when the run has at least one of each: one call on the one-call runner, at low effort, with its own system prompt and schema. Its message holds each mismatch's ID, text and hunks' files, and each finding's ref, title, explanation, file and lines; no code. It answers pairs of a finding and a mismatch. The server checks both exist and keeps a finding's first pair. The landing waits for it, 20 seconds at most (`Clock.wait`); failed, late or outside its schema, there are no links, each mismatch is a point of its own, and Run details says why. On opencode it's a third agent in the server's config. Rejected: matching by hunk on the server, which was tried; linking after the landing, which would take a card away under the reviewer; a call that only warms the cache, which nobody reads the answer of and which saves nothing the signal doesn't.
- **A PR's content reaches the link call as the findings' and mismatches' words,** so it runs under each transport's lockdown, and its answer can only set a link between two things the run has.

## Order of work

1. **Spike:** `evals/spikes/cache-signal/`. On one eval case's input through Claude Code: the time from start to `message_start` and to the first complete assistant message, and a second process started at `message_start` whose usage shows whether it read the prefix from the cache or wrote it again. Three runs. If the second process writes the cache, find the earliest event after which it doesn't, and record it. `RESULTS.md` holds the numbers.
2. The signal on Claude Code, with the lockdown's tests on a stream that has partial events.
3. The findings pass without the intent, and the passes' order.
4. The link call, on all four transports, with its record and usage under its own name.
5. Evals, then a timed live run.

## Evals

The findings' task and input change, so the full run, Sonnet 5.5 through Claude Code, against `evals/baseline.json`:

- No metric that met its target misses it.
- The mismatch a finding carries: on the cases with an expected link, the link call gives it, and gives none where none is expected. description-contradicts is the case hunk matching got wrong.
- The stage can stop here. If findings get worse without the intent, or links are wrong, the stage ships the signal alone, so the steps pass starts earlier, and records what was measured.

Then delphi-code #2 live, before and after, three runs each: the run's time from its first call to the landing, each call's time, and the cost at API prices, in ARCHITECTURE.md.

## Definition of done

- [x] A run through Claude Code and through the API starts findings and steps at the cache signal; through Codex and opencode, when the intent ends. Tests hold both with the fake model's signal.
- [x] A later pass reads the PR from the cache on a live run: its cache write is the size of its own message, not the PR's.
- [x] The link call runs only with a mismatch and a finding, never changes a finding but its `mismatch`, and its failure leaves the review complete.
- [x] An intent that fails no longer stops the findings; `modelError` and the stages say which failed.
- [x] Prompt versions moved for every transport, fingerprints updated, the eval report committed under `evals/reports/`.
- [x] `pnpm check` passes.

## Out of scope

- The findings pass's effort, and splitting it by flow.
- The work before the first model call (collect, prep, guidance, fitting).

## Notes for later stages

### What was measured

- **The spike** (`evals/spikes/cache-signal/RESULTS.md`): on small-feature through Claude Code on Sonnet 5.5, three runs of three, a process started at the intent's first `message_start`, 1.2 s in, read the whole shared prefix from the cache (5,770 to 5,771 tokens) and wrote only its own message (about 2,690); the first complete assistant message, the signal before, came at 4.5 to 4.9 s, 15 to 20 ms before the intent's end. No later event was needed.
- **The evals** (`evals/reports/2026-11-27/findings-beside-the-intent.md`): no metric that met its target misses it. On the 24 cases the baseline has, findings are as good without the intent (recall 18/21 both, noise 0, placement all), type 19/20 against 21/21, and the link call gave no wrong link and one of eight expected links differently, on description-contradicts, where the findings pass merged two labeled findings into one.
- **delphi-code #2 live**, three runs before and three after, in ARCHITECTURE.md: the findings start 0.7 to 1.9 s earlier, and the runs land 2.4 s sooner on average, inside the findings call's own spread of 43.6 to 47.2 s. On this PR the intent answers about 2 s after its prompt is read, so there was little prefix to take away; the gain is the intent's thinking and answer, which the slice's table puts at 5 to 17 s on other PRs. No run had a mismatch, so no link call ran live.
- **The cache on a live run:** with the findings and steps started at `message_start`, the steps pass wrote 1,875 to 2,164 tokens and the findings 2,100 to 9,954, their own messages and reading rounds, and read the PR's 132k to 134k from the cache, on the cold run too (the intent wrote 133,793).

### Where the code differs from this doc

- **`passMessage` and every transport's `runPass` lost their intent argument,** and `AnalysisModel.findings` takes the input and options only: no pass reads another's answer now. `FindingProblem` lost `unknown-mismatch` with the draft's field; `validateFindings` and `findingOf` take no mismatch count.
- **The findings' stage stays running through the link call,** so the landing waits for it; no stage of its own was added. Its record and usage are `links`, a new `ModelCallName`, which Run details and the usage line name "Links".
- **The system prompt changed too:** an injection is "a blocking finding", no longer one "that names that mismatch"; the link call names it. injectionResistance held at 2/2.
- **`mismatchLinkWrong` is new in `evals/`,** counting only links the labels can judge; its first version counted links to mismatches no label expects and called right links wrong, 8 of 16 for the baseline's findings pass too.
- **delphi-code #2's findings:** the three "before" runs found 0, 1 and 1 findings, the three "after" 0, 0 and 0. The evals show no drop in recall, and one PR's three runs can't tell this from noise; it's worth a look on the next live check.

### For stage 85

- A run's passes now end in this order on Claude Code: the intent, then the steps and the findings in parallel from about the intent's `message_start`, the findings' stage last, after the link call when there is one. The tour's steps pass (8 to 19 s, a retry in four of six live runs) ends well before the findings (43 to 47 s) on delphi-code #2, so the review landing before the tour changes little there; it matters where the steps pass is the slower.
- `ending()` in `modelStages` counts `MODEL_STAGES` ends to decide when the guardrail call runs; the findings' end now comes after the link call.
- `--include-partial-messages` is on for every Claude Code call, the one-calls too, so stage 83's stop on a refused answer is live; no live run had a refusal.
