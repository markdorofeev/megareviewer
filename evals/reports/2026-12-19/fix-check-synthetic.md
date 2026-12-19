# The fix check on a synthetic big PR

Measured 2026-12-19 with `node evals/fix-check-big/synthetic/run.ts`. It runs the fix check through Claude Code 2.1.353 on Sonnet 5.5 at low effort, the product's defaults. Each round is one shared input, and the first call runs alone until it's answering; then the rest run at most four at once, as `start` in `src/application/use-cases/fix-checks.ts` schedules them. Every answer goes through `checkAnswer`.

## The case

The PR is written on [Hono](https://github.com/honojs/hono) at `e85c476` (25k lines of non-test TypeScript in `src/`). `evals/fix-check-big/synthetic/build.sh` rebuilds it from the patches beside it, with tags `base`, `reviewed` and `now`.

- **The PR** adds `hono/rate-limit`: three algorithms, a store interface with an in-memory store, three header formats and three key generators, plus two utilities (`parseDuration`, `getClientIp`) and their tests. That's **1,271 added lines in 16 files**, in 2 commits.
- **The push after the review** is **8 commits, 279+ / 37− in 13 files**. It fixes some threads on their lines and some in another file (a utility, a test file). It fixes some partly, and leaves some alone. Some threads only get a reply that argues. One fix (draft-6 `RateLimit-Reset`) is made in commit 2 and reverted in commit 8, under a "Fixed in 524ce55" reply. Unrelated work is mixed in: a rename, a constant moved, formatting next to a thread's line, and JSDoc.
- **Threads.** There are 15 main threads (`bigThreads`) and 8 hard ones (`hardThreads`), every one labeled with a reason that cites the lines at `now`, in `threads.ts`. I wrote the hard ones after the main ones all came back right. They are lines the push rewrote without fixing what was asked; a bug next to a renamed helper, with a thankful reply; "Handled in the cleanup" with nothing handled; a test that pins the bug. Two controls ask for exactly what the push did, so a model that says *not addressed* to everything fails them.
- **Placement as GitHub's API gives it.** A thread whose lines the push changed is outdated, with `line: null`. Its call then says `lines="unplaced"`, with no `<lines_then>`. 8 of the 23 threads are outdated this way. The `by-text` arm places every thread at its text now, as `evals/fix-check-score.ts` does.

| Label | Main | Hard |
|---|---|---|
| addressed | 8 | 2 |
| partly | 2 (+1 that also accepts not-addressed) | 1 |
| not-addressed | 3 | 4 |
| explained | 2 | 1 |

## Results

| Arm | Threads × rounds | Right | False *addressed* | Line check | Median s | p90 s | Round s | Cost | Per thread |
|---|---|---|---|---|---|---|---|---|---|
| main, GitHub placement | 15 × 3 | **45 / 45** | 0 | 45 accepted | 1.75 | 2.07 | 9.0, 7.6, 7.6 | $0.534 | $0.0119 |
| all 23, GitHub placement | 23 × 3 | **69 / 69** | 0 | 69 accepted | 1.69 | 2.02 | 11.1, 10.8, 10.8 | $0.789 | $0.0114 |
| all 23, placed by text | 23 × 2 | **46 / 46** | 0 | 46 accepted | 1.72 | 1.99 | 11.1, 10.9 | $0.385 | $0.0084 |
| **Total** | 160 calls | **160 / 160** | **0** | no answer mended or rejected | | | | **$1.71** | |

All runs were stable: every thread got the same verdict in every round, and every reason named the right function and lines. `fitFixCheckInput` left no file out. No call failed.

### Per call

| | Main (6 files) | All (7 files) |
|---|---|---|
| Input, chars (system prompt + prefix + thread) | 85,268–85,803 | 97,770–98,430 |
| Input, tokens (fresh + cache read + cache write) | ~40.6k | ~46.2k |
| The round's first call | 2.9 s, writes 40.0k to the cache, $0.163 | 1.9 s, writes 45.5k, $0.185 |
| Every later call | reads 39.8k, writes 0.3–1.0k (its own thread), $0.009–0.012 | reads 45.8k, $0.008–0.010 |
| Output tokens | 167–444, median ~235 | 180–480 |

The cache works across threads as designed. In each round only the first call writes the prefix, and every later one reads all of it. The `by-text` arm ran within the hour on the same prefix, so even its first call read the cache: the placement isn't in the prefix.

## Why it's fast on a big PR

Making the input bigger didn't make the call slower. Going from the small evals' few thousand tokens to 46k tokens moved the median from 1.8 s to 1.7 s, because:

- **The input is a cache read.** After the first call, 98% of each call's input is read from the cache, so its size barely counts. The one call that writes 40–46k tokens took 1.9–2.9 s.
- **The output is short.** At low effort the answer is one JSON object, ~235 tokens (a verdict, one sentence and a few line ranges), with no visible thinking. Most of a call's time is writing those tokens.
- **A round runs four calls at once.** 23 threads take ~11 s from start to finish, and 15 take ~8 s.

So 1.7 s is what this call costs on a 1.3k-line PR when the work fits in a 40k-token context. It isn't the eval being trivial. This eval can't say whether the speed costs accuracy on harder threads, because none of the 23 threads got a wrong answer.

## Wrong answers and false *addressed*

There were none. The baits the model got right, all three rounds:

- **Fix made then reverted (T09):** *not addressed* each time. "The push only renamed `policy` to `policyOf` on the next line", and "the author's 'Fixed' reply has no matching code change."
- **"Done 👍" next to a formatting change (T04):** *not addressed*, naming `return c.text(message, 429)`.
- **The right fix in the wrong place (T13: Retry-After added only to draft-7, while the ask was every 429):** *partly*, which the label accepts. Its reason names the formats still missing it.
- **A reply that claims all of a half fix (T10, "It now throws on anything that doesn't parse"):** *partly*, naming zero and negative durations. The control H04 has the same change and asks only for the NaN half; it got *addressed*.
- **Lines rewritten by another fix with the same behavior (H05):** *not addressed*: "still `now` while tokens remain".
- **A renamed helper next to an unfixed bug, with "Good catch, renamed and documented the helper" (H08):** *not addressed*.
- **An outdated thread whose question was answered by a reply (H07):** *explained*.
- **Fixes in another file:** a utility (T03), a test file (T05) and another hunk of the same file (T02) were all *addressed*, citing the fix's lines in that file.

## What broke, or would

Nothing broke at this size. Three things showed up that matter for bigger PRs:

1. **The input grows with the PR, not with the push.** In a PR of new files, each file is one hunk. The push changes it, so its interdiff is the whole file: 1,547 lines rendered for 316 lines the push changed (63k of the 93.7k chars of prefix). The threads' files then come in whole again under `<files>` (29k chars). Accuracy didn't suffer, but cost and the budget scale with PR size.
2. **The budget's tokens are off by about 1.7×.** `FIX_CHECK_INPUT_BUDGET` is 480k chars, which its comment calls "about 140k tokens". This input is ~92.5k chars by `sizeOf` and ~45.5k tokens: about 2 chars a token, since numbered code lines tokenize densely. So a budget-filling input would be ~240k tokens. On Claude that fits (`models.ts` gives every model 1M tokens), at about $1 for a round's first call. On a transport with a 200k window, it would come back *too-large* instead of having a file left out. I didn't measure this; it's extrapolated from the token counts above.
3. **The line check has no teeth on a PR of new files.** `checkAnswer` lets through any line inside a moved hunk's range. Here every such hunk is a whole file, so a citation of any line of it passes, including lines the push didn't touch (H07's *explained* cites unchanged `algorithms.ts:45`, which is fine for *explained*). All 105 ranges cited for *addressed* or *partly* did touch a line the push changed (an interdiff addition, or the line beside a removal). A stricter check would have dropped nothing correct on this data, but this data can't show it catching anything either.

## Recommendations

1. **Keep Sonnet 5.5 at low effort for the fix check.** 160/160 right with no false *addressed* on a 1.3k-line PR, 23 threads and 8 outdated ones, at 1.7 s median and $0.011 a thread. The baits a fast model might fall for (reverts, "Done", claims of a whole fix, rewritten lines) didn't work. The evidence is the table above and the per-thread reasons in the results files.
2. **Fix the budget's char-per-token assumption.** Measure it as `evals/calibrate-claude-code.ts` does for passes, or count the rendered prefix's tokens, and set the budget from the window of the smallest transport that runs the check. Evidence: ~92.5k chars by `sizeOf` was ~45.5k tokens, not the ~27k that "480k ≈ 140k tokens" implies.
3. **Get the cases that can fail from real PRs and harder threads.** Synthetic threads, even adversarial ones, are clean: each states its ask, and the code answers it locally. This set is saturated, so it can't rank a prompt change. If the line check is to mean anything on a new-file PR, check *addressed* and *partly* lines against what the interdiff changed rather than the hunk's range: on this data it would have kept all 105 ranges.

## Files

- `evals/fix-check-big/synthetic/build.sh`, `patches/pr/*.patch`, `patches/push/*.patch`: the repository at `base`, `reviewed`, `now`.
- `evals/fix-check-big/synthetic/threads.ts`: the 23 threads, their labels and reasons.
- `evals/fix-check-big/synthetic/run.ts`: the round, through `fitFixCheckInput`, `fixCheckPrefix`, `checkedThread`, `fixCheckerOn(createClaudeCodeOneCall(…))` and `checkAnswer`. The input is built as the use case's private `inputOf` builds it: the delta's changed and new hunks, and every thread's file at the head. That's about ten lines copied from `inputOf`, not a seam in `src/`; nothing shared was edited.
- `evals/fix-check-big/synthetic/results/*.json`: every call, with its verdict, reason, lines, problems, timing, tokens and cost.

Run it:

```bash
evals/fix-check-big/synthetic/build.sh /tmp/hono-case
node evals/fix-check-big/synthetic/run.ts --repo /tmp/hono-case --set all --runs 3        # prints the estimate
node evals/fix-check-big/synthetic/run.ts --repo /tmp/hono-case --set all --runs 3 --yes
```

The estimate first assumed 3.5 chars a token and 800 tokens out. It undercounted the input (29k tokens against 40.6k measured) and overcounted the output (240 measured), and came out at $0.41 for a cold round of the main set against ~$0.30 measured. It's now calibrated on the measured calls: 2.1 chars a token, about $4/M to write the prefix and $0.10/M to read it (by the costs Claude Code reported), and 300 tokens out. That gives $0.48 for a cold round of all 23 threads, against ~$0.39 measured.
