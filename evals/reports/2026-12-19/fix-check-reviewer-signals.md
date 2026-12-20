# The fix check on real big merge requests, labeled by what reviewers did

Measured 2026-12-19 with `node evals/fix-check-big/reviewer-signals/run.ts --yes --runs 2`: 58 reviewer threads from 41 merged GitLab merge requests of 500 to 6,018 changed lines (median 982), in four projects, through the server's own path: `sinceLastReview`, `fitFixCheckInput`, `checkedThread`, the fix check's prompt, the Claude Code transport (`fixCheckerOn(createClaudeCodeOneCall(...))`) and `checkAnswer`. Claude Code on Sonnet 5.5 at the fix check's default low effort, two runs a thread. Nothing in `src/` or the prompt was changed.

## Headline

| | |
|---|---|
| Right, against the hand checks where there is one, else the label | 103 / 104 calls (99%) |
| False *addressed* | 0 |
| Agreement with the automatic labels | 85 / 94 calls (90%) |
| The labels' own error rate, random sample of 20 read by hand | 1 wrong of the 16 that carry a label (6%); the 4 *unknown* were all really addressed |
| Labels found wrong among the hand-checked disagreements | 3 of 3 (2 *not addressed*, 1 *addressed*) |
| Seconds a call | median 2.2, p90 3.4, longest 5.7 |
| Input a call | median 40k tokens (84k chars), p90 66k, largest 201k tokens (456k chars) |
| Cost at API prices | $8.61 for 116 calls: $0.14 a thread the first time ($8.11 for run 1), $0.008 a thread run again within the hour ($0.50 for run 2) |
| Line check | 112 accepted, 4 mended (cited lines dropped, verdict kept), 0 rejected or made unclear |
| Stable across the two runs | 57 of 58 threads |
| Calls that failed | 0 |

The biggest caveat: **the set has no thread that really wasn't addressed.** Both *not addressed* labels turned out wrong when read (see below). So "0 false addressed" rests on 6 *explained* threads (12 calls, all answered *explained*), one *unclear* and a few *partly*-acceptable ones. That's weak evidence about the error that matters most. In 305 human threads, reviewers re-raised a thread after a push 7 times, and none of those 7 was a real re-raise after a push that failed to fix it. On these projects, a reviewer who comes back almost always finds the thread addressed.

## Where the threads came from

This container can't read GitHub's API for repositories outside megareviewer, so the threads come from gitlab.com's public GraphQL API, which needs no token (see `collect.ts`). Four projects:

| Project | Language | Threads run |
|---|---|---|
| gitlab-org/gitlab | Ruby, JS, Vue | 15 |
| gitlab-org/gitlab-vscode-extension | TypeScript | 13 (2 skipped) |
| gitlab-org/editor-extensions/gitlab-lsp | TypeScript | 15 |
| gitlab-org/cli | Go | 15 |

`collect.ts` saved 100 merged MRs of 500+ changed lines with 3+ discussions, the newest first, leaving out the 6 the real-prs session uses. Each MR is saved under `gitlab/` as it came, so labeling and the eval replay offline. `label.ts` labels every positioned thread whose first note is a human who isn't the MR's author (305 threads), writing `labels.json`. `select.ts` takes 15 a project with a seeded shuffle: every *not addressed* and *explained* thread, up to 3 *unknown*, then *addressed* ones, at most 4 an MR. That gives `threads.json`, with every SHA. The commits are fetched by SHA into blobless, depth-1 bare repositories (`/home/user/data-rs/<project>.git`).

**Heads.** GitLab moves a note's position to each new version while its line is unchanged, and its GraphQL API has no original position. So a note whose position is still on the MR's final head was written on an earlier head we can't read directly. For those, the reviewed head is the last commit before the note, and the line is mapped back from the final head. For other notes, it's the head the position names. The head now is the MR's final head, except for *not addressed*, where it's the last commit before the reviewer's complaint. Bases come from the same diff refs (`baseThen`, `baseNow`), so a rebase doesn't turn up as changes. The diff takes the server's own `git diff` flags, two-dot from GitLab's base, which is already the merge base.

**Labels** (`label.ts`, from what people did, never from the model):
- *not addressed*: the reviewer wrote again after the author replied, with "still", "not fixed" and the like, and a commit came between the review and that note. The comments given are the ones before it.
- *addressed*: resolved by the reviewer, or resolved while the reviewer approved the MR, and either a push changed the line (GitLab's "changed this line in version N" note) or the author said it's done ("done", "fixed", "thanks", …).
- *explained*: resolved the same way, the line never changed, and the author's reply was an argument of 40+ characters.
- *unknown*: anything else, such as unresolved, or resolved by the author without the reviewer's approval.

The comments end at the last one that isn't the reviewer's, so a closing "thanks, resolving" doesn't give the answer away.

Of 305 human threads: 152 addressed, 8 explained, 2 not addressed, 50 unknown, 88 with no push after the review, 5 with a complaint but no commit before it, 2 not on a text line.

## Labels against the code

`hand-checks.json` has each hand check, with the lines it rests on. 20 threads were drawn at random (seeded) before the model's answers were read, plus every disagreement.

- **Random sample, 16 with a label:** 15 right, 1 wrong (6%). `vscode!3355/6e1882f6` is labeled addressed, but the author documented the proxy contract in a separate MR of another project. A push changed the line for another reason, which fooled the "changed this line" rule. The model said *explained* both times, which is right (or *unclear*).
- **Random sample, 4 unknown:** all were really addressed: `cli!4439/456d7a50`, `cli!4475/2280acf7`, `lsp!5092/8bb296d7` and `lsp!5194/5925dba9` (addressed or partly). Unresolved and author-resolved threads on these projects are mostly fixed. The model said *addressed* on all 8 calls.
- **Disagreements:** the label was wrong every time.
  - `lsp!5253/d769e565` (*not addressed*): the reviewer's next note says "the tokenizer handles both examples". The word "still" in a note about a follow-up tripped the rule. The model said *addressed*, which is right.
  - `vscode!3449/f40a0202` (*not addressed*): both requested changes are in at that head. The reviewer called it "a big improvement" and raised a narrower residual case, so the right answer is addressed or partly. The model said *addressed*.
  - `gitlab!262553/86c41078` (*addressed*): the author argued to keep the code, and `num_updated` is still assigned. "Thanks" in the reply tripped the done rule. The model said *explained*, which is right.

So keyword labels from reviewer signals are about 94% right for *addressed*, but useless for *not addressed* (0 of 2) on these projects. Disagreeing with them found label errors, not model errors.

## The model's wrong answer

One call of 104 scored: `lsp!5198/24e9209c` run 2 answered *partly* where the hand check says *addressed*. The blocking bug, a deleted branch coming back, is fixed by comparing against `capsule.localBranches`. The model marked it partly because "the check still runs after the build". That's the author's own design note, not part of the reviewer's ask. Run 1 said *addressed*. It's the only thread whose verdict changed between runs.

`gitlab!280228/18c49182` (unknown, the largest input) answered *unclear* both times, and that's right: the author says they changed `cache_utils.js`, but the MR's final diff no longer touches it. The fix isn't in the changes the check is given.

## What was slow or expensive

Nothing was slow. A call takes about 2 seconds whatever its size, because the answer is a few hundred tokens and low effort thinks little: 201k tokens of input took 4.0 s to write to the cache and 1.4 s to read. The input's size shows up as cost, not time. That's why the first evals were fast too.

Cost is the cache write of each round's shared input: $3.75 a million tokens, on the first thread of each reviewer's round. The 201k-token round cost $0.80 for its first call and $0.02 for a cached one. Over this set, a thread costs $0.14 the first time it's checked. The second run, inside the hour, read every round from the cache: $0.008 a thread.

## What broke, or nearly

1. **The input budget is about 1.5× too generous in tokens.** `FIX_CHECK_INPUT_BUDGET` is 480,000 chars, "about 140k tokens", which assumes about 3.4 chars a token. Measured on 116 calls, the rendered input runs 2.0 to 2.6 chars a token (median 2.2): the line-number gutter and code tokenize densely. `gitlab!280228` fit the budget at 456k chars and came to 201,407 tokens. It ran because Sonnet 5.5's context is larger than 200k, but on a 200k-context model it would fail as too large rather than leave a file out. At the measured rate, 480k chars is about 218k tokens. The file that filled it was `spec/frontend/work_items/mock_data.js`, a fixture that one thread was on.
2. **The line check** mended 4 calls: the model cited lines in hunks the reviewer had already seen (class *seen*), and those were dropped. No verdict depended on them. No *addressed* was made *unclear*.
3. **`fitFixCheckInput`** left a file out as too large once: `doc/api/graphql/reference/objects.md`, on `gitlab!281804`, on a thread the eval didn't run. One thread's file had been deleted at the head (`vscode!3281/fe9c9efb`), so it went in as `left_out="couldn't be read"`. The model answered *addressed* from the deletions in the diff, which is right.
4. **Gone hunks aren't in the input.** `gitlab!280228/18c49182` shows a case: what the PR had at the last review and no longer has isn't shown to the check. Here the answer was still right (*unclear*).
5. **Collection:** 2 threads (`vscode!3547`) were skipped because GitLab's moved positions and a rebase put the line out of reach at the reviewed head. 88 of 305 threads had no push after their review.

## Recommendations

1. **Lower `FIX_CHECK_INPUT_BUDGET` to about 300,000 chars, or count tokens rather than chars.** Measured: 2.2 chars a token, median, and 456k chars came to 201k tokens. Today's 480k-char budget lets a call pass 200k tokens. On a 200k model that's an error where the product means to leave a file out.
2. **Don't take reviewer signals as labels for *not addressed*.** On these four projects, a real re-raise after a failed fix never happened in 305 threads. Both keyword labels were wrong, and disagreements found label errors three times out of three. To measure false *addressed*, build negatives on purpose: run each addressed thread against the head just before its fix commit. Every "done in <sha>" reply names that commit.
3. **Keep the defaults.** Sonnet 5.5 at low effort was right on 103 of 104 scored calls at 40–200k tokens. It never called an *explained* or *unclear* thread addressed, held its answer across runs on 57 of 58 threads, and took 2 s a call. Effort or model changes aren't justified by this set. The cost to watch is the first call of a round with a large file, about $0.80 at 200k tokens.

## Files

- `evals/fix-check-big/reviewer-signals/`:
  - `collect.ts`, `gitlab/`: the saved MRs.
  - `label.ts`, `schema.ts`, `labels.json`: the labels.
  - `select.ts`, `threads.json`: the threads and SHAs.
  - `prepare.ts`, `run.ts`, `summarize.ts`, `show.ts`: the eval, adapted from the real-prs session's `load.ts` and `run.ts`.
  - `hand-checks.json`, `results/claude-sonnet-5-5-low.json`.
- No shared file changed.

## Every thread

| Thread | Label | PR lines | Lines since | Input | Outdated | Verdicts | Seconds | Cost ($) |
|---|---|---|---|---|---|---|---|---|
| cli!4439/456d7a50 | unknown | 524 | 169 | 84k |  | addressed, addressed | 3.8, 2.1 | 0.168, 0.008 |
| cli!4439/7d359632 | addressed | 524 | 169 | 84k | yes | addressed, addressed | 1.9, 1.8 | 0.01, 0.008 |
| cli!4439/eb984ae1 | addressed | 524 | 169 | 84k | yes | addressed, addressed | 1.5, 3.8 | 0.009, 0.011 |
| cli!4475/2280acf7 | unknown | 907 | 194 | 59k |  | addressed, addressed | 2.3, 2.5 | 0.116, 0.006 |
| cli!4491/eb422057 | unknown | 2536 | 947 | 203k | yes | addressed, addressed | 3.3, 2.3 | 0.377, 0.014 |
| cli!4562/9049a75c | addressed | 1160 | 1177 | 118k | yes | addressed, addressed | 3, 5.6 | 0.228, 0.014 |
| cli!4562/96200cb0 | addressed | 1160 | 864 | 84k | yes | addressed, addressed | 3.2, 2.8 | 0.161, 0.008 |
| cli!4562/ce6247aa | addressed | 1160 | 617 | 108k | yes | addressed, addressed | 4, 1.9 | 0.206, 0.009 |
| cli!4562/fd79ffbe | addressed | 1160 | 1078 | 139k | yes | addressed, addressed | 2.8, 1.9 | 0.264, 0.01 |
| cli!4581/26331741 | addressed | 1005 | 1120 | 136k | yes | addressed, addressed | 2.1, 2.2 | 0.013, 0.011 |
| cli!4581/3bc49e22 | addressed | 1005 | 1120 | 136k | yes | addressed, addressed | 3.8, 1.5 | 0.265, 0.01 |
| cli!4603/0c1a72f4 | addressed | 592 | 62 | 41k | yes | addressed, addressed | 2.2, 1.6 | 0.082, 0.005 |
| cli!4715/48098eb2 | addressed | 1015 | 255 | 106k |  | addressed, addressed | 2.6, 1.9 | 0.211, 0.009 |
| cli!4715/49321d63 | addressed | 1015 | 255 | 107k | yes | addressed, addressed | 2, 2.2 | 0.015, 0.01 |
| cli!4716/7501345c | addressed | 708 | 256 | 62k | yes | addressed, addressed | 2.5, 1.7 | 0.123, 0.007 |
| gitlab!262553/86c41078 | addressed | 500 | 138 | 89k |  | explained, explained | 2.2, 1.8 | 0.15, 0.007 |
| gitlab!262553/94d5bea8 | addressed | 500 | 97 | 112k | yes | addressed, addressed | 2.5, 1.8 | 0.172, 0.008 |
| gitlab!262553/fc75cd91 | explained | 500 | 4 | 59k |  | explained, explained | 2, 1.5 | 0.106, 0.006 |
| gitlab!280228/18c49182 | unknown | 695 | 791 | 456k | yes | unclear, unclear | 4, 1.4 | 0.804, 0.022 |
| gitlab!280228/82b844b2 | addressed | 695 | 371 | 66k | yes | addressed, addressed | 3.2, 1.9 | 0.117, 0.007 |
| gitlab!280228/edac9be1 | unknown | 695 | 762 | 140k | yes | addressed, addressed | 3.4, 2.3 | 0.244, 0.01 |
| gitlab!281804/5255ae8b | addressed | 1171 | 187 | 73k | yes | addressed, addressed | 1.9, 2 | 0.014, 0.007 |
| gitlab!281804/a9aea6ff | addressed | 1171 | 187 | 74k | yes | addressed, addressed | 2.7, 2.1 | 0.124, 0.007 |
| gitlab!281804/fd33f98d | unknown | 1171 | 187 | 134k | yes | addressed, addressed | 2.1, 1.6 | 0.213, 0.008 |
| gitlab!282158/073e2785 | explained | 2028 | 309 | 129k |  | explained, explained | 1.9, 1.7 | 0.011, 0.009 |
| gitlab!282158/7452851c | explained | 2028 | 309 | 130k |  | explained, explained | 2.5, 1.5 | 0.228, 0.008 |
| gitlab!282158/8774b335 | explained | 2028 | 309 | 131k |  | explained, explained | 1.4, 1.5 | 0.013, 0.008 |
| gitlab!282158/d4282137 | explained | 2028 | 309 | 130k |  | explained, explained | 1.6, 1.8 | 0.011, 0.009 |
| gitlab!282658/66f79e8b | addressed | 582 | 41 | 39k | yes | addressed, addressed | 2.7, 2.1 | 0.072, 0.006 |
| gitlab!282815/17fce374 | addressed | 1132 | 88 | 49k |  | addressed, addressed | 2.2, 1.7 | 0.083, 0.005 |
| lsp!5092/8bb296d7 | unknown | 558 | 268 | 88k | yes | addressed, addressed | 2.7, 2 | 0.153, 0.008 |
| lsp!5177/318c8567 | addressed | 822 | 11 | 18k | yes | addressed, addressed | 2.4, 2.2 | 0.036, 0.005 |
| lsp!5181/bec844db | addressed | 1127 | 85 | 70k | yes | addressed, addressed | 3.7, 1.8 | 0.13, 0.007 |
| lsp!5194/5925dba9 | unknown | 1482 | 95 | 85k |  | addressed, addressed | 4.4, 1.8 | 0.148, 0.007 |
| lsp!5195/9de181a3 | addressed | 1539 | 2 | 17k | yes | addressed, addressed | 2.6, 1.7 | 0.032, 0.004 |
| lsp!5198/24e9209c | addressed | 597 | 167 | 46k | yes | addressed, partly | 3, 2.2 | 0.082, 0.006 |
| lsp!5198/ff8b805a | unknown | 597 | 71 | 56k | yes | addressed, addressed | 2.3, 1.8 | 0.1, 0.006 |
| lsp!5214/5622d660 | addressed | 817 | 588 | 284k | yes | addressed, addressed | 4.6, 2.7 | 0.473, 0.016 |
| lsp!5214/f9b3083d | addressed | 817 | 635 | 117k | yes | addressed, addressed | 3.3, 1.8 | 0.204, 0.008 |
| lsp!5238/76ee9f62 | addressed | 1780 | 1219 | 132k | yes | addressed, addressed | 3.4, 2.1 | 0.231, 0.01 |
| lsp!5238/bec6e1b9 | addressed | 1780 | 194 | 77k | yes | addressed, addressed | 3.2, 2.3 | 0.137, 0.008 |
| lsp!5253/d5f8ad28 | addressed | 982 | 340 | 104k | yes | addressed, addressed | 2, 2.1 | 0.011, 0.009 |
| lsp!5253/d769e565 | not-addressed | 982 | 340 | 104k | yes | addressed, addressed | 3.1, 2.1 | 0.189, 0.009 |
| lsp!5253/de131304 | addressed | 982 | 340 | 104k | yes | addressed, addressed | 2.7, 2.6 | 0.013, 0.01 |
| lsp!5255/6c647a8a | addressed | 935 | 318 | 102k | yes | addressed, addressed | 2.5, 2.2 | 0.184, 0.009 |
| vscode!3281/6c9d2b4a | addressed | 3656 | 372 | 75k | yes | addressed, addressed | 2.7, 2.8 | 0.153, 0.008 |
| vscode!3281/fe9c9efb | addressed | 3656 | 1628 | 116k | yes | addressed, addressed | 3.4, 2.5 | 0.233, 0.011 |
| vscode!3355/6e1882f6 | addressed | 618 | 583 | 128k | yes | explained, explained | 2.4, 1.8 | 0.235, 0.009 |
| vscode!3368/6458d28f | addressed | 6018 | 10 | 21k | yes | addressed, addressed | 1.6, 1.5 | 0.006, 0.004 |
| vscode!3368/dae3f621 | unknown | 6018 | 10 | 22k |  | addressed, addressed | 3, 1.7 | 0.042, 0.004 |
| vscode!3375/7da4a84d | unknown | 696 | 29 | 59k |  | addressed, addressed | 2.5, 1.7 | 0.103, 0.006 |
| vscode!3375/923ed414 | addressed | 696 | 143 | 49k | yes | addressed, addressed | 1.8, 1.5 | 0.09, 0.005 |
| vscode!3386/7b9f0efc | addressed | 930 | 407 | 59k | yes | addressed, addressed | 2.2, 1.5 | 0.114, 0.006 |
| vscode!3386/b187a522 | addressed | 930 | 300 | 80k | yes | addressed, addressed | 2.5, 2.3 | 0.151, 0.008 |
| vscode!3413/5e96937b | addressed | 580 | 62 | 59k |  | addressed, addressed | 1.6, 1.6 | 0.012, 0.006 |
| vscode!3413/648ee744 | explained | 580 | 62 | 57k |  | explained, explained | 2.2, 1.6 | 0.101, 0.005 |
| vscode!3413/a9715331 | addressed | 580 | 62 | 57k |  | addressed, addressed | 2, 1.9 | 0.009, 0.006 |
| vscode!3449/f40a0202 | not-addressed | 619 | 317 | 50k | yes | addressed, addressed | 3.3, 2.4 | 0.092, 0.006 |
