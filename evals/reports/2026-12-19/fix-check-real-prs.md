# The fix check on real reviews of big pull requests

Measured 2026-12-19 with `node evals/fix-check-big/real-prs/run.ts --yes --runs 2`, through the signed-in Claude Code 2.1.353 on Sonnet 5.5 at the fix check's default low effort. Every call used the server's own path: `sinceLastReview` for the delta, `fitFixCheckInput` for the shared input, `checkedThread`, the product's prompt and `fixCheckerOn` on the Claude Code transport, then `checkAnswer`. The eval adds no prompt of its own. Code: `evals/fix-check-big/real-prs/`. The numbers come from `node evals/fix-check-big/real-prs/summarize.ts default then-lines medium`.

## Headline

| | Default arm (low effort, 2 runs) |
|---|---|
| Right | **124 / 132** (94%): TypeScript 66 / 70, C 58 / 62 |
| False *addressed* | **0**, in 42 calls where it could happen (21 threads whose label doesn't accept *addressed*) |
| Seconds a call | median **1.9**, p90 **3.3**, longest 5.5 |
| Input a call | median 45k tokens, largest 215k |
| Cost at API prices | $5.30 for 132 calls: **$0.040 a thread**. In a round, the first call writes the input to the cache ($0.11 median, up to $0.86); each later one reads it ($0.013) |
| Line check | 126 accepted, 6 mended (1 changed the verdict), 0 failed |
| Files `fitFixCheckInput` left out | none |
| Verdicts that differed between runs | 3 of 66 threads |

All eight wrong answers are on **outdated** threads: threads whose lines the push changed, so the host no longer places them. The server sends these as `lines="unplaced"`, with no `lines_then`. 43 of the 66 threads are outdated.

## Why the calls are fast, even at 45k tokens

Real pull requests make the input 10–50 times larger than the synthetic cases, but the call stays at about 2 seconds:

- **The cache carries the input.** A reviewer's threads share one input. Across the run, Claude Code read 7.8M tokens from the cache and wrote 1.0M. A call that writes the cache is barely slower: its median is 2.3 s at 41k tokens, and the largest, at 214k tokens, took 4.4 s.
- **The answer is short.** Calls wrote 270 output tokens on average, and at low effort there is almost no thinking.
- **Medium effort doesn't change that.** One run of all 66 threads at medium: median 2.0 s, p90 3.8 s, 64 / 66 right.

So the 1.8 s the synthetic evals measured holds on real pull requests. That isn't an artifact of tiny inputs: reading the cache is fast and the answer is short.

## The cases

There are 66 threads from 12 real reviews. The labels accept: 40 *addressed* only; 4 *addressed*/*partly*; 1 *addressed*/*explained*; 21 that don't accept *addressed* (6 *not-addressed*, 5 *explained*, 2 *partly*, and 8 split between those and *unclear*).

| Review | Language | Changed lines | Since the review | Threads | Reviewer |
|---|---|---|---|---|---|
| gitlab-lsp !4902, ACP sessions in child processes | TS | 3,415 in 28 files | 743 lines, 22 hunks | 7 | juhee.lee |
| gitlab-lsp !4954, web search setting | TS | 1,640 in 36 files | 853 lines, 47 hunks | 6 | mltheuser.gitlab |
| gitlab-lsp !5203, CLI web search | TS | 1,604 in 33 files | 277 lines, 27 hunks | 5 | elwyn-gitlab |
| gitlab-lsp !4891, instance feature flags | TS | 928 in 18 files | 314 lines, 20 hunks | 7 | andrei.zubov |
| gitlab-vscode-extension !3530, drafts in MR overviews | TS, Vue | 1,616 in 33 files | 451 lines, 17 hunks | 6 | kjamoralin |
| gitlab-vscode-extension !3562, auth error messages | TS | 1,002 in 18 files | 240 lines, 12 hunks | 4 | juhee.lee |
| git: builtin fsmonitor part 3 (rebased between v1 and v2) | C, shell | 2,332 in 24 files | 796 lines, 24 hunks | 7 | Stolee, Ævar, Torsten |
| git: path-walk API | C, shell | 1,165 in 9 files | 308 lines, 3 hunks | 5 | Karthik, J. Tan, Patrick |
| git: trace2 stopwatch | C | 1,461 in 17 files | 112 lines, 9 hunks | 4 | Ævar, Junio |
| git: mktree recursive | C | 1,338 in 17 files | 320 lines, 12 hunks | 7 | Junio, Patrick, Eric |
| git: repack drop filtered | C | 1,428 in 9 files | 52 lines, 6 hunks | 5 | Junio |
| git: trailer API refactor | C | 896 in 7 files | 83 lines, 11 hunks | 3 | Junio |

**Where they come from.** This container can't read GitHub's API for repositories outside megareviewer, so GitHub pull requests were out. GitLab's public GraphQL gave merge requests with positioned notes. The reviewed head is the head the notes were written on (`position.diffRefs`, or the last commit before the review); the head now is the MR's final head; the bases come from each version's diff refs. The fetched MR data is in `gitlab/`, so the eval replays offline. The git project's mailing list (GitGitGadget's mirror) gave C series: v1 is the reviewed head and v2 the head now. Each thread is one inline remark, anchored on the last patch line it quotes. Each review is one reviewer's round, as on the server: its input holds the files of that reviewer's threads only.

**How the labels were made.** Helper agents read each remark and diffed the reviewed head against the head now, and wrote a label with a reason citing the head's lines. I checked against the code every label that isn't plain *addressed*, and every label a wrong answer disagrees with (for example, at the head `while(` is still at builtin/mktree.c:112, and `sleep 1 &&` is still at t7527:851). I spot-checked the *addressed* labels. Replies and resolved flags were hints only. All labels were frozen before any run. The cases are data: repository, commits, thread, label and reason, in `cases/*.json`. The loader checks that each anchor's text is on its line at the reviewed head.

Two caveats about thread shape:
- An email thread's remark is the reviewer's own words without the quoted patch, which is close to a GitHub comment body.
- GitLab system notes ("changed this line in version 3") were left out.

## Wrong answers (default arm)

| Thread | Label | Answer | Why |
|---|---|---|---|
| fsmonitor-part3/test-sleep ×2 | not-addressed | unclear | The reviewer asked "This sleep is unfortunate. Do we really need it?" and nobody answered. The thread is outdated, so the model couldn't tell which of the file's five `sleep 1`s was meant. **Label dispute:** the prompt's own rule makes an unanswered question *unclear*, so the label should have accepted it. It was frozen before I noticed. |
| trace2-stopwatch/thread-name-truncation ×2 | addressed | not-addressed | Ævar asked to split the functional change (truncation moved to the perf backend) from the type change. v2 dropped the functional change instead, and the limit is back in tr2_tls.c:55-56. The model read the request literally and saw no split. **Partly a label dispute:** a request about commit structure can't be seen in the PR's diff. Safe direction. |
| lsp-instance-flags/direct-read-comment-reason ×2 | addressed / partly | not-addressed | The reviewer said the comment's reason was wrong because "onChanged doesn't replay". The author rewrote it to say onChanged does replay, which is true: instance_feature_flags.ts:281, `listener(new Map(this.#featureFlags))`. That line is unchanged context, so the model only had the reviewer's claim and took it as fact. In the lines-then arm it found line 281 and said *partly* (right). Safe direction. |
| lsp-web-search-setting/retry-approval-after-failed-turn-off #1 | addressed | not-addressed | Fixed another way than the author's reply described: reconcile now runs only for `SendPrompt`, gitlab_backend.ts:1041-1045. One run in two looked for the described fix, didn't find it, and said not-addressed. Unstable in every arm. |
| lsp-web-search-setting/defer-web-search-tip #2 | addressed | addressed → **unclear** by the line check | The fix was to take the tip out of the MR, which put input_tips.ts back as it is on main. Its hunks are *gone* from the delta, so no line of the fix is in `<changes_since_review>`. The model cited input_tips.ts:17-29 at the head; the line check dropped those lines and changed the verdict to *unclear*. The other run, and both runs in the other arms, cited lines that count. |

**No false *addressed*.** Every wrong answer goes the safe way: *not-addressed* or *unclear* where the label says (partly) addressed.

## Arms

| Arm | Right | False addressed | Median / p90 s | Cost |
|---|---|---|---|---|
| Default: low effort, as the server sends it | 124 / 132 | 0 | 1.9 / 3.3 | $5.30 |
| Lines then: an outdated thread also gets its lines as the reviewer saw them (`--then-lines`) | 127 / 132 | 0 | 1.9 / 2.4 | $1.55* |
| Medium effort (1 run) | 64 / 66 | 0 | 2.0 / 3.8 | $0.74* |

\* These two arms ran at the same time and shared the cache, so their costs are understated. Compare their latency and accuracy, not their cost.

- **Lines then** fixed direct-read-comment-reason (2 / 2). It did not fix test-sleep: one line, `sleep 1 &&`, matches five places in the file. The gain, 3 calls, is within noise.
- **Medium effort** got the same threads wrong as low effort, and nothing better.

## What broke, or would

1. **The input budget is in the wrong unit.** `FIX_CHECK_INPUT_BUDGET` is 480k characters, which its comment calls "about 140k tokens… room in a 200k context". Fitted over all 66 inputs, Claude counts **5.7k + chars / 2.36 tokens**, so 480k characters is about **210k tokens**. On top of that, `sizeOf` counts the files without the line numbers the prompt adds to every line, about 7 characters a line. lsp-web-search-setting's shared input fits by `sizeOf`, but it rendered at 493k characters (a 5,720-line test file is in it), and its call took **214k tokens**. It worked because Sonnet 5.5 through Claude Code has room for it; on a model with a 200k window the call would fail as too large, with no file left out first. Nothing else came near: the next largest input was 59k tokens.
2. **Outdated threads lose their place.** 65% of these real threads are outdated at the head now, because addressing a comment usually changes its lines. The server sends them with no lines and no `lines_then`, though the host still has the original line and commit. All eight wrong answers were on such threads.
3. **A fix that takes code out of the PR can't be cited.** Hunks the push made *gone* aren't in `<changes_since_review>`, and `checkAnswer` doesn't allow their lines. An *addressed* that rests on them becomes *unclear* (defer-web-search-tip #2).
4. The line check also dropped a range in five other answers without changing the verdict: four repack-filtered answers cited read-cache.c:1973-1982, which runs past the changed hunk, and one lsp-cli-web-search answer cited a range of workflow_web_search_opt_in.ts outside the changes. That is harmless.

The transport had no failures and no retries, and nothing timed out.

## Recommendations

1. **Measure the budget in tokens, on the rendered prefix.** Count what `fixCheckPrefix` renders, at about 2.3 characters a token, plus about 6k tokens of transport overhead, against the chosen model's window. Evidence: the fit above, and the 214k-token call on lsp-web-search-setting, which a 200k-window model would refuse.
2. **Give an outdated thread its lines as the reviewer saw them.** GitHub keeps `originalLine` and the comment's original commit; GitLab keeps the note's original position. Read those lines at that commit and send them as `lines_then`, optionally with a few lines around them, since one line can occur several times. Evidence: 43 of 66 threads are outdated; all 8 wrong answers are outdated; with `lines_then` the score went from 124 to 127, and the direct-read case was fixed.
3. **Show the model the gone hunks, and let the line check accept their lines.** Add them to the input as "what the reviewer saw that the push took out", and accept their old-side lines in `checkAnswer`. Evidence: defer-web-search-tip, where the fix was reverting a file and the right *addressed* was turned into *unclear*.

And: **keep low effort.** Medium was no more accurate and no faster.

## What it cost, and what changed

- **Spend:** $7.59 at API prices across 330 calls (default $5.30, lines then $1.55, medium $0.74), against a limit of $25. The calls ran on the signed-in plan.
- **Shared files:** none changed. The root Vitest config only includes `evals/*.test.ts`, so the loader's test has its own config: `pnpm vitest run --config evals/fix-check-big/real-prs/vitest.config.ts`.
- **Clones:** the eval reads from `/home/user/data/{ggg,lsp,vscode}.git` by default. Pass `--clone <url>=<dir>` to point elsewhere. GitLab's commits are fetchable by SHA; GitGitGadget's v1/v2 tags carry the series.

## Every thread

`✗` marks a wrong verdict. Input tokens are those of the first run's call.

| Thread | Label | Outdated | Input tokens | Default (low) | Lines then | Medium |
|---|---|---|---|---|---|---|
| fsmonitor-part3/reason-zero-naming | addressed | yes | 64k | addressed, addressed | addressed, addressed | addressed |
| fsmonitor-part3/statfs-error-is-compatible | addressed | yes | 64k | addressed, addressed | addressed, addressed | addressed |
| fsmonitor-part3/or-chain-checks | not-addressed | yes | 65k | not-addressed, not-addressed | not-addressed, not-addressed | not-addressed |
| fsmonitor-part3/vfs4git-check-upstream | explained | yes | 65k | explained, explained | explained, explained | explained |
| fsmonitor-part3/reason-message-api | addressed | yes | 45k | addressed, addressed | addressed, addressed | addressed |
| fsmonitor-part3/test-sleep | not-addressed | yes | 64k | unclear ✗, unclear ✗ | unclear ✗, unclear ✗ | unclear ✗ |
| fsmonitor-part3/case-insensitive-prereq | addressed | yes | 57k | addressed, addressed | addressed, addressed | addressed |
| lsp-acp-child-process/reject-overlapping-load | addressed | yes | 89k | addressed, addressed | addressed, addressed | addressed |
| lsp-acp-child-process/connect-before-eager-init | addressed | yes | 89k | addressed, addressed | addressed, addressed | addressed |
| lsp-acp-child-process/share-options-as-env | partly | yes | 89k | partly, partly | partly, partly | partly |
| lsp-acp-child-process/tag-host-logs-with-pid | partly |  | 89k | partly, partly | partly, partly | partly |
| lsp-acp-child-process/lint-ban-bun-spawn | addressed |  | 89k | addressed, addressed | addressed, addressed | addressed |
| lsp-acp-child-process/method-parity-test | explained/not-addressed |  | 89k | explained, explained | explained, explained | explained |
| lsp-acp-child-process/session-close-follow-up | explained/partly |  | 89k | explained, explained | explained, explained | explained |
| lsp-cli-web-search/refused-turn-on-not-on | addressed | yes | 52k | addressed, addressed | addressed, addressed | addressed |
| lsp-cli-web-search/empty-env-var-unset | addressed | yes | 52k | addressed, addressed | addressed, addressed | addressed |
| lsp-cli-web-search/token-check-before-fallback | addressed | yes | 50k | addressed, addressed | addressed, addressed | addressed |
| lsp-cli-web-search/notice-from-backend-gate | addressed | yes | 51k | addressed, addressed | addressed, addressed | addressed |
| lsp-cli-web-search/resolver-fail-closed | explained/not-addressed |  | 51k | explained, explained | explained, explained | explained |
| lsp-instance-flags/clear-flags-on-reconfigure | addressed/partly |  | 32k | addressed, addressed | addressed, addressed | addressed |
| lsp-instance-flags/load-signal-class | addressed | yes | 32k | addressed, addressed | addressed, addressed | addressed |
| lsp-instance-flags/shared-override-helper | addressed |  | 32k | addressed, addressed | addressed, addressed | addressed |
| lsp-instance-flags/direct-read-comment-reason | addressed/partly | yes | 32k | not-addressed ✗, not-addressed ✗ | partly, partly | partly |
| lsp-instance-flags/dispose-api-reconfigured | addressed | yes | 32k | addressed, addressed | addressed, addressed | addressed |
| lsp-instance-flags/switchview-listener-pileup | addressed | yes | 32k | addressed, addressed | addressed, addressed | addressed |
| lsp-instance-flags/undeclared-disposable-dep | addressed | yes | 31k | addressed, addressed | addressed, addressed | addressed |
| lsp-web-search-setting/failed-write-unknown | addressed | yes | 214k | addressed, addressed | addressed, addressed | addressed |
| lsp-web-search-setting/admin-policy-wording | addressed/explained | yes | 215k | addressed, addressed | addressed, addressed | addressed |
| lsp-web-search-setting/retry-approval-after-failed-turn-off | addressed | yes | 215k | not-addressed ✗, addressed | addressed, not-addressed ✗ | addressed |
| lsp-web-search-setting/e2e-scenario-instead-of-mocks | addressed | yes | 215k | addressed, addressed | addressed, addressed | addressed |
| lsp-web-search-setting/defer-web-search-tip | addressed | yes | 214k | addressed, unclear ✗ | addressed, addressed | addressed |
| lsp-web-search-setting/keep-flow-identity-query | addressed | yes | 214k | addressed, addressed | addressed, addressed | addressed |
| mktree-recursive/release-calls-clear | addressed | yes | 40k | addressed, addressed | addressed, addressed | addressed |
| mktree-recursive/while-space | not-addressed |  | 40k | not-addressed, not-addressed | not-addressed, not-addressed | not-addressed |
| mktree-recursive/gitlink-skip-lookup | addressed | yes | 40k | addressed, addressed | addressed, addressed | addressed |
| mktree-recursive/reject-nonzero-stage | addressed | yes | 40k | addressed, addressed | addressed, addressed | addressed |
| mktree-recursive/duplicates-should-die | explained | yes | 41k | explained, explained | explained, explained | explained |
| mktree-recursive/df-path-len-sanity-check | not-addressed |  | 41k | not-addressed, not-addressed | not-addressed, not-addressed | not-addressed |
| mktree-recursive/iterator-advance-return | addressed/partly | yes | 41k | addressed, addressed | addressed, addressed | addressed |
| path-walk-api/tagged-blob-comment | not-addressed |  | 45k | not-addressed, not-addressed | not-addressed, not-addressed | not-addressed |
| path-walk-api/deeper-tree-in-test | not-addressed |  | 45k | not-addressed, not-addressed | not-addressed, not-addressed | not-addressed |
| path-walk-api/why-sorted-compare | not-addressed/explained |  | 45k | not-addressed, explained | not-addressed, not-addressed | not-addressed |
| path-walk-api/test-batches-grouped | addressed | yes | 31k | addressed, addressed | addressed, addressed | addressed |
| path-walk-api/test-helper-leak | addressed |  | 31k | addressed, addressed | addressed, addressed | addressed |
| repack-filtered/filter-to-check-upfront | addressed | yes | 101k | addressed, addressed | addressed, addressed | addressed |
| repack-filtered/post-read-flag-first-site | addressed | yes | 101k | addressed, addressed | addressed, addressed | addressed |
| repack-filtered/post-read-flag-second-site | addressed | yes | 101k | addressed, addressed | addressed, addressed | addressed |
| repack-filtered/new-index-sparsity-read-only | explained |  | 101k | explained, explained | explained, explained | explained |
| repack-filtered/sdir-extension-read-only | explained |  | 101k | explained, explained | explained, explained | explained |
| trace2-stopwatch/flex-array-thread-name | partly/explained | yes | 14k | explained, explained | explained, explained | explained |
| trace2-stopwatch/thread-name-truncation | addressed | yes | 13k | not-addressed ✗, not-addressed ✗ | not-addressed ✗, not-addressed ✗ | not-addressed ✗ |
| trace2-stopwatch/fixed-size-thread-name | addressed/partly | yes | 10k | addressed, addressed | addressed, addressed | addressed |
| trace2-stopwatch/size-t-cleanup-separately | explained |  | 13k | explained, explained | explained, explained | explained |
| trailer-refactor/opts-first-parameter | addressed | yes | 76k | addressed, addressed | addressed, addressed | addressed |
| trailer-refactor/format-trailers-deep-nesting | explained/not-addressed |  | 76k | explained, explained | explained, explained | explained |
| trailer-refactor/iterator-non-trailer-tests | not-addressed/explained |  | 76k | explained, explained | explained, explained | explained |
| vscode-auth-errors/misleading-403-scope-message | addressed | yes | 26k | addressed, addressed | addressed, addressed | addressed |
| vscode-auth-errors/log-keeps-url | addressed | yes | 25k | addressed, addressed | addressed, addressed | addressed |
| vscode-auth-errors/share-scope-check-drop-404 | addressed |  | 26k | addressed, addressed | addressed, addressed | addressed |
| vscode-auth-errors/raw-resource-name-in-message | addressed | yes | 25k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/put-keeps-diff-position | addressed | yes | 40k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/refetch-failure-not-save-failure | addressed | yes | 39k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/ctrl-enter-during-review | addressed |  | 39k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/app-test-draftsfetch | addressed |  | 39k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/integration-tests-draft-commands | addressed |  | 39k | addressed, addressed | addressed, addressed | addressed |
| vscode-drafts-overview/upstream-put-request | explained/unclear |  | 39k | explained, explained | explained, explained | explained |
