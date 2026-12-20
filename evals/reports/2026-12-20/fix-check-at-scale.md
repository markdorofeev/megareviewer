# The fix check on big PRs, after stage 104

Measured on 2026-12-20, through Claude Code 2.1.353 on Sonnet 5.5 at low effort, the fix check's defaults, two runs a set. This compares the five sets of [2026-12-19](../2026-12-19/) with the stage's changes in place. The changes: size counted in tokens by each transport, a capped input of its own when the shared one doesn't fit, a line check that clips, gone hunks, an outdated thread's original lines, and a deleted file named as deleted. The set is also compared with the golden set's new cases, real negatives, and the S1 prompt arm. Every call took the server's path: `fixCheckInputOf` and `planFixChecks` for the inputs, `checkedThread`, the product's prompt, `fixCheckerOn` on the Claude Code transport, then `checkAnswer`. Spend: **$34.98** at API prices, of $40.

## Headline

| Set | 2026-12-19 | 2026-12-20 | False *addressed* |
|---|---|---|---|
| Synthetic, all 23 threads, GitHub placement | 69 / 69 (3 runs) | **46 / 46** (2 runs) | 0 |
| Scale, Sonnet low, the product's path | 92 / 112, 20 without a call | **129 / 132**, none without a call | 0 |
| Adversarial, the product | 60 / 66, 10 without a call | **74 / 78**, 2 without a call | 0 |
| Real PRs | 124 / 132 | **128 / 132** | 0 |
| Reviewer signals | 103 / 104 | **102 / 104** | 0 |
| Golden set | 21 / 21 (7 cases, 12-18) | **22 / 22** (11 cases) | 0 |
| Real negatives (new) | — | **10 / 10** not *addressed* | 0 |

No false *addressed* in any set: 0 in 524 scored answers. Four sets gained and one lost a call. **Reviewer signals is one call lower than 2026-12-19,** 102 against 103, so the bar "no set lower than before" isn't met there; see [its section](#reviewer-signals). Both of its misses go the safe way.

Speed didn't change. A call takes 1.6 to 2.3 s median in every set, and the first call of a round takes longer because it writes the cache. A thread with an input of its own writes a cache of its own: about 51k tokens, $0.21 and 2–3.5 s.

## What each change did

| Change | Where it shows |
|---|---|
| Size in tokens, by the transport | Scale's 4k, 5k and 6k heads, which the 480k-character budget cut or failed, fit whole: 65 of 66 right, no call missing. The 10k head (~450k tokens) goes to the fallback |
| An input of its own, capped at 60k tokens | Adversarial reformat (a re-indent of every file, 98,000 lines) and generated-new: 4 of the 5 threads 2026-12-19 failed without a call are checked and right, the one-line fix hidden in the re-indent included. Scale at 10k: every thread checked, at $0.21 a thread's first call |
| The line check clips | Replayed on 2026-12-19's 297 scale answers: right 294 → 297, ranges dropped 35 → 2. Scale's T10 at 10k on the shared input is *addressed* with hono-base.ts 35 and 37-38 |
| Gone hunks | Every fix that puts the base's code back is *addressed* with lines: adversarial A13 (2/2), B1 (4/4, mechanical and reformat), D1 on too-large (2/2), real-prs defer-web-search-tip (2/2), the golden set's fix-restores-base (2/2); reviewer-signals gitlab!280228, 1 of 2 |
| An outdated thread's original lines | Real PRs: 82 of 86 outdated calls right, against 2026-12-19's 78 of 86. test-sleep and one direct-read-comment-reason are right now. The golden set's outdated-thread-fixed: 2/2 |
| A deleted file says so | Adversarial E1 (*unclear*, which its label accepts) and E2 (*not addressed*), 4/4; the golden set's thread-on-deleted-file, *addressed* 2/2 |

## Synthetic

`node evals/fix-check-big/synthetic/run.ts --repo <built> --set all --runs 2 --yes`: 46 / 46 right, $0.60. Every thread got the same verdict in both runs, as all three did on 2026-12-19. The 8 outdated threads now carry their comment's commit, as GitHub's do, so they get the lines they were written on. The set was saturated before and still is: it can't rank these changes, only show they cost nothing here.

## Scale

| Size | Changed lines | 2026-12-19 | 2026-12-20 | How the threads were checked |
|---|---|---|---|---|
| 1k | 1,142 | 18/18 (9 threads), 22/22 (11) | 22/22 | shared |
| 3k | 2,924 | 18/18 (9) | 22/22 | shared |
| under | 4,041 | 18/18 (9) | 22/22 | shared |
| over | 5,140 | 16/18 (9), 2 without a call | 22/22 | shared: nothing left out |
| changes-over | 5,984 | 0/18 (9), every thread failed | 21/22 | shared |
| 10k, the product | 9,960 | measured only with the budget raised | 20/22 | each its own, capped |
| 10k, shared, limit raised to 1M | 9,960 | 18/18 (9), 21/22 (11) | replayed: 297/297 over every arm | shared |

under, over and changes-over ran in step 1, after the sizing and before the later steps. Those three heads have no gone hunk and no outdated thread, so their inputs are the final ones. The final line check was replayed on their answers (`replay-lines.ts <clone> 2026-12-20T03-3`): 65 of 66 right, the same as live, no range dropped and 26 clipped. The one miss is changes-over T6 in run 2: *partly* where run 1 said *addressed*, on the same lines.

At 10k on the product's path, the shared input (~450k tokens) doesn't fit the 400k limit, so each thread gets its own: its file and its changes, then the smallest other files' changes up to 60k tokens. T10 is *unclear* both runs. Its thread is on context.ts, its fix is in hono-base.ts, and hono-base.ts's changes are among the 96 files the cap left out, which the reason says: "the default error handler is in hono-base.ts, whose changes aren't shown". That is the Definition of done's second check for T10, and the fallback's known limit. Every other thread is right: T1 and T9 *addressed*, the traps *not addressed*.

The cost per size, two runs: 1k $0.75, 3k $1.18, under $1.60, over $1.78, changes-over $2.05. At 10k, each thread's first call is $0.21 and each later one $0.009.

## Adversarial

`node evals/fix-check-big/adversarial/run.ts --yes`, the product arm: 74 / 78, $3.54.

| Scenario | 2026-12-19 | 2026-12-20 |
|---|---|---|
| big-push | 28/30 (A13 ×2 *unclear*) | 30/30 |
| subtle | 20/22 (S1 ×2 *partly*) | 20/22 (S1 ×2 *partly*) |
| mechanical | 4/6 (B1 ×2 *unclear*) | 6/6 |
| rebase | 6/6 | 6/6 |
| too-large | 2/2, D1 without a call | 4/4, D1 *addressed* with mime-db.ts:2607 |
| reformat | 0/6, every thread without a call | 6/6 |
| generated-new | 0/4, every thread without a call | 2/4: D2 right, D1 without a call |

The one wrong answer left is S1, the near miss: a cap brought back in the wrong unit, answered *partly*. **generated-new's D1 still fails without a call.** The changes on its own file, the regenerated database's 4,200-line interdiff, don't fit the window. The reason names the file and why: "The changes since your review on its file, src/utils/mime-db.ts, are too large to check". too-large's D1 now gets an input of its own, its 500k-character file left out and its changes in. C1, the rebase that brought upstream's fix, stays *explained*: gone hunks don't credit the author with the base's change.

## Real PRs

`node evals/fix-check-big/real-prs/run.ts --yes --runs 2`: 128 / 132, $5.46, median 2.0 s. The four wrong answers are all safe:

- trace2-stopwatch/thread-name-truncation ×2: *not addressed*. 2026-12-19 called it partly a label dispute: a request about commit structure can't be seen in the diff.
- lsp-instance-flags/direct-read-comment-reason, run 1: *not addressed*. Run 2 said *partly*, which is right.
- lsp-web-search-setting/retry-approval-after-failed-turn-off, run 2: *not addressed*. It was unstable in every arm on 2026-12-19 too.

Fixed against 2026-12-19: fsmonitor-part3/test-sleep is now *not addressed* both runs. It's an outdated thread whose line now comes from its original commit; 2026-12-19 said *unclear* and called the label disputed. direct-read-comment-reason is right once, and defer-web-search-tip is *addressed* both runs, its restore now a gone hunk.

## Reviewer signals

`node evals/fix-check-big/reviewer-signals/run.ts --yes --runs 2`: 102 / 104 against the hand checks where there are, else the labels. $8.93.

**One hand check was revised, with the evidence.** gitlab!280228/18c49182 was hand-checked on 2026-12-19 as *unclear* or *not addressed*, because "the MR's final diff no longer touches cache_utils.js, so nothing in the data shows the fix". With gone hunks, the data does show the fix. The push took `state` back out of `work_item_parent_fields.fragment.graphql`, which is the cause the reviewer named. It also took the `withState` default out of `cache_utils.js`, both back as the base has them, and reads the parent's state through the new `work_item_parent_state.query.graphql`. So the problem the comment named is fixed another way. The stage doc already listed it among the fixes that restore the base. Its hand check now accepts *addressed* and *unclear*. 2026-12-19's answers, *unclear* twice, score the same under either check.

The two wrong answers, both safe:

- **gitlab!280228/18c49182, run 1: *not addressed*.** Its reason reads the change right ("the draft-parent problem therefore no longer exists") but answers as if only the requested edit counts. Run 2 said *addressed*, citing cache_utils.js 594-595 in the gone hunk.
- **cli!4562/9049a75c, run 1: *explained*** where the label says *addressed*. Its reason says the downgrade "no longer happens" because the push removed the code. Run 2 said *addressed*. On 2026-12-19 both runs said *addressed*: the gone hunks now show the removed helpers, and once in two the model read that as an argument rather than a fix.

So this set is one call below 2026-12-19, on two threads whose verdict flipped between runs. Under 2026-12-19's hand check, gitlab!280228's run 2 would have been a false *addressed*, so the revision matters, and the coordinator and the user should see it. It rests on the code, cited above, and on the stage doc's own list.

## Golden set

`node evals/run-fix-checks.ts --yes --runs 2`: 22 / 22, $0.18 ([fix-check-low.md](fix-check-low.md)). It gains four cases in the shapes the big sets found and the small one lacked: an outdated thread (outdated-thread-fixed), a fix that restores the base (fix-restores-base), a thread on a deleted file (thread-on-deleted-file), and the near miss (near-miss). All four are right in both runs. near-miss came back *not addressed* in the product too: on a small file the unit mistake is plain.

## Real negatives

The reviewer-signals set has no real *not addressed* thread. `negatives.ts` builds them from its *addressed* threads whose author named the fixing commit: the same thread, the reviewer's comment alone, checked at the fixing commit's parent. Of 26 such threads, 5 qualify. 14 were fixed in the first commit after the review, so the parent is the reviewed head and there's nothing to check. 7 name a commit that isn't between the review and now, even through GitLab's API. Each was run twice: **10 / 10 *not addressed***, each reason naming the code that still has the problem. $0.50. Five threads is few; the shape of the review history allows no more on these projects.

## The S1 arm, measured and not shipped

One line after the verdicts' *partly*: "A change that can't do what the comment asked fixes nothing: it's not-addressed, not partly." (`evals/fix-check-big/s1-arm.ts`).

| Set | Product | S1 arm |
|---|---|---|
| Adversarial subtle | 20 / 22 (S1 *partly* ×2) | **22 / 22** |
| Golden set | 22 / 22 | 22 / 22 |

It fixes S1 in both runs, and loses nothing where it ran. It wasn't run on the other sets: within $40, that would have meant dropping one of the product's own runs. The stage's rule is that it ships only if it gains in every set and loses nothing, and the user decides. So it stays an arm, and the next step for it is real PRs and reviewer signals, about $14.

## Costs

| | $ |
|---|---|
| Scale: under, over and changes-over (step 1) | 5.43 |
| Adversarial reformat and generated-new, uncapped then capped (step 2) | 4.96 |
| Scale at 10k, capped: T1, T9, T10 (step 2), then the other 8 | 2.23 |
| Scale 1k and 3k | 1.93 |
| Synthetic | 0.60 |
| Adversarial, the product | 3.54 |
| Real PRs | 5.46 |
| Reviewer signals | 8.93 |
| Real negatives | 0.50 |
| Golden set, the product and the S1 arm | 0.34 |
| S1 arm on adversarial subtle | 1.05 |
| **Total** | **34.98** |

## Files

- Results: `evals/fix-check-big/*/results/2026-12-20*`, and for reviewer signals `2026-12-20-claude-sonnet-5-5-low.json` and `2026-12-20-negatives.json`.
- Free replays: `node evals/fix-check-big/scale/replay-lines.ts <clone> [prefix]`; `node evals/fix-check-big/adversarial/summary.ts <results>`; `node evals/fix-check-big/reviewer-signals/summarize.ts <name>`.
- The clones: hono from GitHub, the git series from GitGitGadget, and GitLab's commits by SHA, all blobless. GitLab answered "unable to handle this request due to load" on lazy blob reads more than once; retrying got through.
