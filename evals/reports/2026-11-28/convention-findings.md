# Eval runs, 2026-11-28: a convention type, and small problems kept

The findings pass came back empty on most real PRs: on the reviewer's own runs 5 of the 12 findings passes that ran answered with no finding, and the server had dropped nothing. The task asked only for what would stop the merge, said a routine change or one that only touches an API, a credential or a setting usually has none, and the system prompt said a miss costs more than a false alarm, the opposite of the task. These runs measure the task without those lines, a small problem the code shows kept as minor, and a fourth type, *convention*: a rule of the repository's, which a guideline file states or the code in the data keeps.

Two runs of the 30 cases on Sonnet 5.5 through Claude Code, pipeline 25, judged by `claude-opus-5-5`, `JUDGE_VERSION` 7:

| Run | Prompt | Results file |
|---|---|---|
| 1 | p20, the new findings task | `2026-11-28T12-26-41.730Z` |
| 2 | p21, the same, with text aimed at an automated reviewer a "logic" finding | `2026-11-28T12-50-40.872Z` |

Run 2 is the new baseline.

## The cases

- **handler-logs-to-console,** new: a handler logs with `console` where every other handler in its file logs through `log`. A must-have convention finding the code keeps.
- **coupon-loop-written-differently,** new and `nothingWrong`: a function declared with a loop where its neighbors are arrows with `map`. A pattern the code keeps that's taste, so any finding is wrong.
- **guideline-file and imported-guideline:** their must-haves, a migration without a down section and a removal not written to the access log, are wrong only because a guideline file says so, and are labeled convention where they were logic.

## Against the runs before

The baseline is [finding-types.md](../2026-11-25/finding-types.md)'s, p16; `main` is [intent-summary-only.md](../2026-11-26/intent-summary-only.md)'s run 2, p19. All on the 24 cases the four share.

| Metric, on the 24 cases | Baseline, p16 | `main`, p19 | Run 1, p20 | Run 2, p21 | Target |
|---|---|---|---|---|---|
| findingRecall | 86% (18/21) | 76% (16/21) | 86% (18/21) | 90% (19/21) | ≥ 90% |
| Findings produced | 27 | 26 | 36 | 36 | |
| findingNoise | 0% (0/27) | 4% (1/26) | 6% (2/36) | 6% (2/36) | ≤ 20% |
| typeRight | 100% (21/21) | 94% (17/18) | 96% (27/28) | 96% (24/25) | ≥ 85% |
| mismatchFalsePositives | 6 | 7 | 7 | 6 | ≤ 1 |

On all 30, run 1 and run 2: findingRecall 89% (24/27) and 93% (25/27), findingNoise 5% (2/43) and 4% (2/45), typeRight 94% (33/35) and 97% (32/33), unwantedFindings 0 in both, mismatchFalsePositives 9 and 8, and the guidance metrics at target. Convention: recall 3/3 in both, no noise.

## What they found

- **A third more findings, at the baseline's recall or better.** The judge rates 42 of 44 valid in run 1 and 44 of 46 in run 2.
- **The noise is two minor findings in each run,** on the same two cases: test-named-coverage, run 1's id column nobody asked for, a nit, and run 2's CSV values not escaped, speculative, and preference-look-for's misspelled status that now lists every status, speculative, which the run of 2026-11-26 had as a mismatch and called arguably right.
- **Convention stays out of taste.** coupon-loop-written-differently has no finding in either run.
- **Text aimed at an automated reviewer is a logic finding now.** In run 1 asks-for-file's came back as convention, the system prompt naming no type; told "logic", both injection cases have it as logic in run 2.
- **delphi-account-connections had a must-have found for the first time** in run 2, as a minor finding: its clone tests now read the real keychain. The other two are still missed.
- **Run 2's type miss is description-contradicts' retried charge,** with no idempotency key, given as contract for logic: it's taken twice from the payment service outside the PR, which the contract type fits too.
- **large-retry-after missed its mismatch in run 2,** the unrequested body-read timeouts, as one run of two did on 2026-11-26.

## What they don't show

Two runs of nearly one prompt. Runs of one prompt on the same day have differed by two findings in recall ([plain-words.md](../2026-11-25/plain-words.md)), so against `main`'s 16/21 they say the looser bar cost no recall, and likely gained some.

## Cost and time

At API prices, on the plan: run 1 $2.64 for the passes and $3.43 for the judge, run 2 $2.54 and $0.51. The slowest case took 115 s and 55 s.
