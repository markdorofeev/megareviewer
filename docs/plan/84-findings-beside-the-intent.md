# Stage 84: Findings beside the intent

**Status:** In progress (branch claude/ai-review-performance-ideas-dc16b0)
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

- [ ] A run through Claude Code and through the API starts findings and steps at the cache signal; through Codex and opencode, when the intent ends. Tests hold both with the fake model's signal.
- [ ] A later pass reads the PR from the cache on a live run: its cache write is the size of its own message, not the PR's.
- [ ] The link call runs only with a mismatch and a finding, never changes a finding but its `mismatch`, and its failure leaves the review complete.
- [ ] An intent that fails no longer stops the findings; `modelError` and the stages say which failed.
- [ ] Prompt versions moved for every transport, fingerprints updated, the eval report committed under `evals/reports/`.
- [ ] `pnpm check` passes.

## Out of scope

- The findings pass's effort, and splitting it by flow.
- The work before the first model call (collect, prep, guidance, fitting).

## Notes for later stages
