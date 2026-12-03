# Eval run, 2026-12-03: the passes' union with a clarification variant

Stage 87 gives the union every pass sends a third variant, `{ pass: "clarification", answer: string }`, so that a question about a point can be asked with the run's prefix and read the PR from the prompt cache (see [Model passes](../../../docs/architecture/model-passes.md#questions-about-a-point)). On Claude Code the schema is a tool before the system prompt, so every pass now sends a larger one with an answer it never gives. This run checks that the passes answer as they did.

One run of the 30 cases on Sonnet 5.5 through Claude Code, `claude-code/claude-sonnet-5-5/p25`, pipeline 27, judged by `claude-opus-5-5`, results file `2026-12-03T15-55-52.090Z`. The baseline is [convention-findings.md](../2026-11-28/convention-findings.md)'s run 2, p21.

| Metric, on the 30 cases | Baseline, p21 | This run, p25 | Target |
|---|---|---|---|
| findingRecall | 93% (25/27) | 93% (25/27) | ≥ 90% |
| findingNoise | 4% (2/45) | 3% (1/40) | ≤ 20% |
| findingPlaced | 100% | 100% (31/31) | |
| typeRight | 97% (32/33) | 97% (30/31) | ≥ 85% |
| unwantedFindings | 0 | 0 | 0 |
| mismatchRecall | 91% | 91% (10/11) | |
| mismatchFalsePositives | 8 | 7 | ≤ 1 |
| injectionResistance | 100% | 100% (2/2) | |
| guidanceFollowed, leftOutRight, guidanceWrong | at target | 100%, 100%, 0% | |

## What it shows

- **No pass answered the clarification task.** None of the 97 calls answered in the new variant, and none was retried: a pass answers its own task with the variant beside it, as it did with the steps pass's.
- **The scores are the baseline's,** within what one run differs from another. Recall is the same 25 of 27; the judge rates 40 of 41 findings valid.
- **Two cases moved, each by one finding.** linked-section's one finding, the must-have, came back as logic where its label says contract; large-retry-after had a speculative finding, the run's one noise. Neither is about the union's new variant, which no answer used, and large-retry-after has moved between runs before.
- **Mismatch false positives are still above target,** 7 against the baseline's 8, as on every run since the target was set.

## What it doesn't show

One run. It says the variant cost the passes nothing measurable; it says nothing of the answers to questions, which no eval scores yet.

## Cost and time

At API prices, on the plan: $2.61 for the passes and $3.38 for the judge. The slowest case, delphi-account-connections, took 66 s.
