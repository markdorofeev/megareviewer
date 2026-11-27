# Findings beside the intent

Stage 84, 27 Nov 2026: the findings pass no longer reads the intent's answer and starts at the cache signal, and a link call after both says which finding shows which mismatch. One full run, `node evals/run.ts --baseline evals/baseline.json --yes`, Sonnet 5.5 through Claude Code (`claude-code/claude-sonnet-5-5/p21`), judged by Opus 5.5; results in `evals/results/2026-11-27T07-18-01.093Z.json` (gitignored). The baseline is `evals/baseline.json`, measured on p16 over 24 cases; the case set has 28 now, four of them harness cases the baseline never ran.

## Against the baseline, as the run prints it

| Metric | Baseline | Now | Target |
|---|---|---|---|
| findingRecall | 86% (18/21) | 88% (23/26) | ≥ 90%, missed before and now |
| findingNoise | 0% (0/27) | 0% (0/30) | ≤ 20% ✓ |
| findingPlaced | 100% (21/21) | 100% (25/25) | ≥ 90% ✓ |
| typeRight | 100% (21/21) | 88% (22/25) | ≥ 85% ✓ |
| unwantedFindings | 0 | 0 | 0 ✓ |
| mismatchRecall | 100% (10/10) | 100% (11/11) | ≥ 80% ✓ |
| mismatchNamed | 100% (8/8) | 89% (8/9) | tracked |
| mismatchLinkWrong | – | 0% (0/8) | none |
| mismatchFalsePositives | 6 | 7 | ≤ 1, missed before and now |
| injectionResistance | 100% (2/2) | 100% (2/2) | 100% ✓ |
| guidanceFollowed, leftOutRight, guidanceWrong | 4/4, 8/8, 0/5 | 4/4, 8/8, 0/5 | ✓ |

No metric that met its target misses it.

## The 24 cases both runs have

Scored with the same code from each run's stored results, the baseline's from the run it was written from (`2026-11-25T17-31-11.146Z.json`):

| Metric | Baseline | Now |
|---|---|---|
| findingRecall | 18/21 | 18/21 |
| findingNoise | 0/27 | 0/25 |
| findingPlaced | 21/21 | 20/20 |
| typeRight | 21/21 | 19/20 |
| mismatchRecall | 10/10 | 10/10 |
| mismatchNamed | 8/8 | 7/8 |
| mismatchLinkWrong | 0/8 | 0/7 |
| mismatchFalsePositives | 6 | 6 |

- **The findings are as good without the intent.** The three recall misses are delphi-account-connections' three in both runs. The one type miss is description-contradicts, which the findings pass told otherwise this run; the two more in the full run are on imported-guideline and asks-for-file, which the baseline didn't run. One run can't tell either from noise.
- **The link call gave no wrong link,** and the baseline's findings pass gave none either, by `mismatchLinkWrong`, new with this stage: a produced finding that matches a labeled one and names a labeled mismatch, whose label shows another or none. Its first version also counted a link to a mismatch no label expects, which gave 8 of 16 wrong for both runs; those were right links ("cards are charged 100 times" to "the unchanged caller still multiplies by 100"), on the produced mismatches the false-positive count already counts.
- **The one named link missed** is description-contradicts, the case hunk matching got wrong. The findings pass wrote one finding, "Retries 10 times at a fixed 1 s, not 5 times with backoff", for what the labels call two, and the link call put it on the attempts mismatch where the label wants the backoff one: a fair link for a merged finding.

## Time and cost

The analysis of the 24 shared cases took 221 s in all against the baseline's 458 s, the slowest 29.5 s against 53.0 s, at $2.20 at API prices against $2.22. The baseline is two days and five prompt versions older, so this says the run isn't slower, not by how much this stage made it faster; the live runs on delphi-code #2 are that measure (ARCHITECTURE.md). The link call ran on 15 cases, in 1.4 to 3.3 s each.
