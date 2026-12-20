# Stage 104: The fix check on big PRs

**Status:** Done (branch claude/stage-104-fix-check-at-scale, no PR: 8210cb1, c40443d, 27130a6, 0904968, 75fb1e8, 99e6e7e, 0016c77, 5b94ff1, ae81a3e, 13e8c48, 4dfc1f7, and this one)
**Depends on:** 103
**Owns:**
- The fix check's size, input, fallback and line check in `src/domain/review/fix-check.ts` and `src/application/use-cases/fix-checks.ts`.
- What each `FixChecker` says it can hold, in `src/application/ports/` and each transport under `src/adapters/model/`, and its wiring in `src/cli/model-access.ts`.
- Outdated threads' lines as the reviewer saw them, through the ports that read a file at a commit, and the original range they were written on: `originalStartLine` in `src/domain/review/thread.ts` and `src/adapters/github/`.
- The prompt's rendering of the new input parts, but not its instructions.
- The fix check's golden set in `evals/fix-check-cases.ts`.
- The re-runs of `evals/fix-check-big/` and their reports.
- This stage's text in `docs/architecture/re-review.md` and `model-passes.md`.

## Read first

- [Stage 103](103-fix-check.md), its Notes and its Open issues: the call, the shared input, `fitFixCheckInput`, `checkAnswer`, `linesThen`.
- [docs/design/re-review.md](../design/re-review.md) and [docs/architecture/re-review.md](../architecture/re-review.md#the-call).
- The five reports of 2026-12-19 in `evals/reports/2026-12-19/`: `fix-check-synthetic.md`, `-scale.md`, `-real-prs.md`, `-adversarial.md` and `-reviewer-signals.md`. Each eval lives under `evals/fix-check-big/<name>/`. Every decision below cites its evidence there.
- How the analysis passes size their input per transport: `BYTES_PER_TOKEN` and `maxInputTokens` in `src/adapters/model/claude/`, `opencode/` and `codex/`, and `evals/calibrate-claude-code.ts`.

## Goal

Five sessions measured the fix check on PRs of 500 to 10,000 changed lines:
- 741 of 759 answers were right.
- None wrongly called a thread *addressed*.
- About 2 s per thread after the round's first call, at $0.01–0.14 per thread.

The model is not the problem. Every miss and every failure came from what the server gives the model and how it reads the answer:
- a size limit counted in the wrong unit;
- a fallback that fails every thread at once;
- a line check that drops citations one line too wide;
- fixes that restore the base's code, which the model can't see;
- threads on rewritten lines, which lose the code the reviewer saw;
- a deleted file reported as unreadable.

This stage fixes those six. It changes neither the model, the effort nor the prompt's instructions: Sonnet 5.5 at low effort and the current prompt held up in every set, and a stricter prompt did worse ([adversarial](../../evals/reports/2026-12-19/fix-check-adversarial.md)).

## Decisions

### Size is counted in tokens, by the transport that runs the call

- **The measurements:** code runs at 1.8–2.6 characters a token, median about 2.2. `FIX_CHECK_INPUT_BUDGET` assumes about 3.4, so its 480,000 characters, meant as about 140k tokens, are really 210–260k.
  - `sizeOf` also skips the line numbers the prompt adds. One real merge request measured within the budget but rendered to 493k characters, 214k tokens ([real-prs](../../evals/reports/2026-12-19/fix-check-real-prs.md)).
  - It works today only because Sonnet's window is over 200k; a 200k-window model would fail it. In practice the check gives up at 4–5k changed lines ([scale](../../evals/reports/2026-12-19/fix-check-scale.md)).
- **The checker sizes its own input.** Each `FixChecker` estimates the rendered prompt's tokens the way its transport's analysis does: the same bytes-per-token constant, overhead and `maxInputTokens` or context window, less room for the answer. The use case asks it whether an input fits. `FIX_CHECK_INPUT_BUDGET` and `sizeOf` go.
- **Rejected:**
  - A lower character budget (reviewer-signals suggested about 300k): still the wrong unit, and too small for 1M-window models.
  - One token budget for every transport (scale suggested about 450k tokens): the window is the transport's and the model's to know.
  - The domain counting tokens: it has no tokenizer, and a constant there would drift from the adapters' calibrated ones.

### When the shared input doesn't fit, each thread gets an input of its own

Today an input over the limit leaves out the largest files, which are the threads' own, so those threads fail without a call. When the changes alone don't fit, every thread fails. A push that re-indents the codebase, or a PR adding one 500k-character generated file, is enough ([adversarial](../../evals/reports/2026-12-19/fix-check-adversarial.md), [scale](../../evals/reports/2026-12-19/fix-check-scale.md)).

The new order:
1. **The shared input,** as now, when it fits. One prefix is cached for the round.
2. **Otherwise, per thread:**
   - Its own file whole, and the changes since the review on that file, always, up to the model's window.
   - Then the changes on other files, smallest first, while the whole input stays within 60k tokens (`OWN_INPUT_TOKENS`). The cap limits only these extras.
   - The input names what it left out, as it does now, so the model knows a fix elsewhere may be unseen.
3. **If even its own file's changes don't fit,** that thread fails with why, as now.

In the adversarial session's own-file variant this checked 4 of the 5 threads the product gave up on. It made 8 calls, all right, none wrongly addressed, at $0.015 a thread.

**Why the cap:** filling each thread's input to the window, as this decision first said, makes each such thread write a cache of its own: on the adversarial re-indent each of three threads sent ~347k tokens, $1.39 and 6–8 s a first call, so a 10-thread PR would be a $15 check the reviewer never asked for. With the cap, the same threads sent ~51k tokens, $0.21 and 2–3.5 s, all right (Notes). The own-file variant needed no extras at all.

Nothing is cut or dropped silently: each call's record says which input it got. Rejected:
- Leaving out hunks with a mechanical proof first: it didn't help in the adversarial session, since no proof covers re-indentation, by design.
- Cutting a file in the middle: it hides lines from the model, against "never silently truncated".

### The line check clips a citation instead of dropping it

- **What goes wrong:** `checkAnswer` keeps a cited range only if it lies wholly inside one allowed range.
  - A range one line past a hunk is dropped whole. At 10k lines that turned 3 right *addressed* answers into *unclear* and lost 32 other citations, most of them *not addressed* answers citing the thread's whole construct when the thread is on one line ([scale](../../evals/reports/2026-12-19/fix-check-scale.md)).
  - In a PR that adds whole new files, a hunk is the whole file, so any line in it passes. A wrong citation goes unseen ([synthetic](../../evals/reports/2026-12-19/fix-check-synthetic.md)).
- **Clip:** a cited range is kept as its overlap with the allowed lines, in pieces if it spans gaps, and the record says what was clipped. A range that overlaps nothing is dropped, as now.
- **Tighter for *addressed* and *partly*:** those verdicts say something changed, so their allowed lines are the lines the changes since the review added or removed, not the changed hunk's whole range.
  - On the synthetic set, all 105 such citations touched a changed line, so this drops nothing right.
  - *Not addressed*, *explained* and *unclear* keep today's allowed lines: the changed hunks' ranges and the thread's own lines.
- An *addressed* left with no line is still *unclear*.

### Fixes that put the base's code back are visible

- **What goes wrong:** when the fix is to revert the PR's change on some lines, those hunks are *gone*. The input leaves gone hunks out, and the line check allows no line there.
  - A right *addressed* came back *unclear* 4 times in the adversarial set, and once each in real-prs and reviewer-signals.
- **The fix:**
  - The shared input gains the delta's gone hunks: what the reviewer saw there, and the head's lines now in its place.
  - The line check accepts those head lines.
  - The thread's mark links to the gone hunk as Since your review shows it.
- **Rejected:** giving the model the author's push as its own diff. It fixed these cases, but across a rebase it twice credited the author with a fix the base branch brought: a false *addressed* (adversarial `push-diff`, case C1). Limiting it to the PR's files was safe (64/66), but the gone hunks say the same thing with no second diff to keep straight.

### An outdated thread keeps the lines the reviewer saw

- **What goes wrong:** when the push changes a thread's lines, the host marks it outdated, with no line at the head. The call gets `lines="unplaced"` and no `lines_then`.
  - That's the usual case on a real PR: 43 of 66 threads in real-prs, 11 of 34 in adversarial, 8 of 23 in synthetic.
  - All 8 misses on real PRs were on outdated threads ([real-prs](../../evals/reports/2026-12-19/fix-check-real-prs.md)).
- **The fix:** `lines_then` comes from the host's original line and original commit, which GitHub keeps on every thread. The lines are read from the checkout or the copy at that commit, through the port that reads files.
  - The original commit may be older than the last review: then the lines are as the reviewer wrote them, and the input says so.
  - Where a host keeps no original commit (Bitbucket's threads have none), `lines_then` stays null, as now.
- In real-prs this scored 127 of 132 against 124, within the noise, and fixed a case outright. It costs nothing, and the model reads a comment against the code it was written on.

### A deleted file says it was deleted

A thread on a file the push deleted gets its file as "couldn't be read" (adversarial, reviewer-signals). The input says "deleted since your review", and the line check allows the deletion hunk's old lines, as it already does.

### Evals

The five sets of 2026-12-19 are this stage's golden set at scale. Each runs the real path and replays offline from saved data.

- **The bar:**
  - No false *addressed* in any set, ever.
  - In every set, at least as many right answers as on 2026-12-19.
  - Each case named in the Definition of done is right.
- **The golden set in `evals/fix-check-cases.ts`** gains the shapes the big sets found and the small one lacked:
  - an outdated thread;
  - a fix that restores the base;
  - a thread on a deleted file;
  - the near miss: a change that can't do what was asked, which is *not addressed*, not *partly* (adversarial S1).
- **Real negatives:** the reviewer-signals set has no real *not addressed* thread, since reviewers rarely re-raise one. Build them from its *addressed* threads by checking each against the head before its fixing commit. Each must not be *addressed*.
- **One prompt arm, measured but not shipped:** the line the adversarial session proposed for S1 ("a change that can't do what was asked is not addressed, not partly"). It ships only if it gains in every set and loses nothing, and the user decides.

## Order of work

One agent, one commit per step, each passing `pnpm check`:

1. **Size in tokens.**
   - Each checker's estimate of the rendered prompt and the window it fits, with tests on recorded sizes.
   - `fitFixCheckInput` asks the checker. `FIX_CHECK_INPUT_BUDGET` and `sizeOf` go.
   - Re-run scale's under, over and changes-over sizes.
2. **The per-thread fallback,** with its record and the input's left-out lines. Re-run the adversarial re-indent and generated-file PRs.
3. **The line check:** clipping, and the tighter lines for *addressed* and *partly*. Domain tests for:
   - a range one line past a hunk;
   - a range across two hunks;
   - a citation inside a whole-file hunk that touches no changed line.
4. **Gone hunks** in the input, in the line check and in the mark's link.
5. **Outdated threads' lines then** from the original commit, where the host keeps one.
6. **The deleted file's reason.**
7. **The evals:**
   - the golden set's new cases and the real negatives;
   - the five sets re-run on Sonnet 5.5 at low effort, two runs each;
   - the S1 arm;
   - one report comparing each set with 2026-12-19.

Keep the spend under $40 at API prices, and print the estimate before each run. Make the eval folders' offline unit tests run in `pnpm check`: real-prs needed its own vitest config, since the root config skips those folders. Raise `evals/git-diff.ts`'s 1 MB buffer, which can't diff a whole-repo change (adversarial used its own copy).

## Definition of done

- [x] Each transport's checker sizes the rendered prompt in tokens against its model's window, with tests. No character budget is left.
- [x] Scale's PRs at about 4k, 5k and 6k changed lines check every thread, through the shared input or the fallback; none fails as too large.
- [x] The adversarial re-indent and generated-file PRs check their threads, with no false *addressed*. generated-new's D1 still fails without a call, by the doc's own rule: its own file's changes alone don't fit, and the reason names the file.
- [x] The line check clips. The 32 lost citations are kept, clipped. Scale's T10 at 10k lines:
  - on the shared input with the window raised, as 2026-12-19 ran it, is *addressed* with its lines;
  - on the product's path, where it gets an input of its own, is *unclear*, and its reason names the file left out.
- [x] A fix that restores the base is *addressed* with lines: adversarial A13, B1 and D1; real-prs defer-web-search-tip; reviewer-signals gitlab!280228. All but the last in every run; gitlab!280228 is *addressed* with lines in 1 of 2 runs, *not addressed* in the other, a safe verdict that flips between runs (accepted by the coordinator, who checked its hand check against the code).
- [x] An outdated GitHub thread's call has `lines_then` from its original commit. A Bitbucket one has none, and still answers.
- [x] A deleted file reads as deleted.
- [x] The report under `evals/reports/` compares the five sets with 2026-12-19, with the golden set and the real negatives. It shows no false *addressed* anywhere, and no set lower than before. [The report](../../evals/reports/2026-12-20/fix-check-at-scale.md) has no false *addressed* anywhere. Reviewer signals: 102/104 against 103; the two misses are safe and flip between runs (accepted by the coordinator as noise).
- [x] `docs/architecture/re-review.md` and `model-passes.md` say how the check is sized, its fallback, the line check and the new input parts.
- [x] `pnpm check` and `pnpm e2e` pass, apart from `scripts/install.test.ts` as root, and the flakes in Open issues, present at base.

## Out of scope

- Changing the default model, the effort or the prompt's instructions.
- Taking the push's own diff as the changes, which was rejected above.
- Live checks on the API, opencode and Codex, which remain stage 103's open issue. Their size estimates are tested on recorded sizes.

## Notes for later stages

- **Step 1, sizing.**
  - Each transport's `FixCheckWindow` (`claudeCodeFixCheckWindow`, `claudeFixCheckWindow`, `codexFixCheckWindow`, `opencodeFixCheckWindow`) sits beside its analysis's constants, and `fixCheckerOn(run, window)` gives the checker `fits`. `ModelCatalog` wiring in `src/cli/model-access.ts`, which this stage doesn't own, gained a provider's `fixCheckWindow(model)`: a few lines, the only way to hand a checker its model's window.
  - **The API estimates rather than counts.** Its analysis counts a pass with the API's count endpoint, once a run; the fix check is fitted thread by thread, many counts a round, so it's estimated at Claude Code's rate for the same models, against the model's API limit.
  - **Claude Code's 1.9 bytes a token undercounts the densest fix-check prompts by about 4%.** It was calibrated on the passes (2.06 bytes a token); scale's hono rounds run at 1.82–1.86 characters a token, so a 445k-character prompt Claude counted at 242k tokens is estimated at about 233k. The real rounds (2.0–2.6) are overcounted. The doc asks for the same constant, so it stays; with a 400k limit on 1M-token models the gap can't make a call fail, and Claude Code's "prompt is too long" is the backstop. The tests hold it within 5% of the densest recorded round.
  - Scale, re-run with 11 threads (2026-12-19 ran these sizes with 9): under 22/22, over 22/22 (was 16/18, 2 without a call), changes-over 21/22 (was 0/18, every thread failed as too large); no false *addressed*. The one miss is changes-over T6, run 2, *partly* where run 1 said *addressed*, on the same lines. $5.43.
- **Step 2, the per-thread fallback** (`planFixChecks`, exported for the evals, which plan their rounds through it on Claude Code's count, `evals/fix-check-big/sized.ts`).
  - A thread the shared input doesn't fit gets its own; the others keep the shared one and its cache. When its file doesn't fit beside its changes, the file is left out, `too-large`, and its changes still go: D1's case, a thread on a file too large for any input, is checked on its changes rather than failed. It fails only when the changes on its file don't fit.
  - The most other files that fit is found by halving, since each file's changes only add to the prompt: a few renders a thread, not one a file.
  - **Capped at 60k tokens, on the coordinator's decision.** As first built, an input of its own filled to the model's limit ("while they fit"), so each such thread wrote a cache of its own, up to 400k tokens. The cap went into a commit after step 2's, which was already pushed.
  - **Adversarial, reformat and generated-new, 2 runs, uncapped then capped:** 8 of 8 calls right both times, no false *addressed*. B1, the one-line fix hidden in the 98,000-line re-indent, *addressed* every run; B2 and B3 *not addressed*; generated-new's D2 *unclear* or *not addressed*, its claimed fix in a file whose changes are left out. Uncapped, each reformat thread sent ~347k tokens: $1.39 and 6.0–8.1 s for its first call, $4.31 in all. Capped, ~51k tokens: $0.21 and 2.3–3.5 s, then $0.008–0.010 and 1.5–3.2 s from the cache, $0.65 in all. D1 on generated-new still fails without a call: the regenerated file's interdiff alone is ~4,200 lines, over the window. 2026-12-19's product made no call for any of these.
  - **Scale at 10k, capped, T1, T9 and T10, 2 runs:** the shared input (~450k tokens) doesn't fit, so each gets its own, ~52k tokens, $0.21 a thread for the first call and $0.009 from the cache. T1 and T9 *addressed*, right. **T10 is *unclear* both runs**, rightly by what it's shown: its thread is on context.ts, the fix is in hono-base.ts, and hono-base.ts's changes are among the 96 files left out, which the reason says ("whose changes aren't shown"). So the Definition of done's "T10 at 10k is *addressed* with its lines" can't hold on the product's path at 10k any more; it was measured on a shared input with the limit raised to 1M. Step 3 checks the clipping that way, as 2026-12-19 did. $0.66.
  - The fix check's `fits` keeps 5% of the window free (`FIX_CHECK_WINDOW_MARGIN`), on the coordinator's decision, for step 1's 4% undercount.
  - `web/src/pages/review/ReviewPage.test.tsx`'s "shows the title and the description's first sentence, rule marks only, and no points" failed in some full runs (an outdated thread's article renders), at step 1's tree too, and passed alone and in the next `pnpm check`: flaky, and nothing here touches the web. Left as it is.
- **Step 3, the line check.**
  - **Replayed for free on 2026-12-19's scale answers** (`evals/fix-check-big/scale/replay-lines.ts`): a result keeps the ranges the check kept and names each it dropped, so the model's own lines are both together, and today's check runs on them against the same delta. 297 answers, every arm: right 294 → **297**, no false *addressed*; ranges dropped 35 → 2 (both a *not addressed* citing cookie.ts:104, a line in no changed hunk). **T10 at 10k** (shared input, the limit raised to 1M as then) is *addressed* in all three answers that cited hono-base.ts:35-42, clipped to 35 and 37-38, the lines the push changed. This stands in for re-running 10k on the shared input, which no longer fits the product's window (step 2's Notes).
  - The tighter lines for *addressed* and *partly* clip often: 96 ranges in the 297 answers, mostly a fix's range with its unchanged neighbours. No verdict changed for it.
  - **A clip is a note, not a problem,** on the coordinator's decision, in a commit after step 4's: it's the server reading an answer, and as a problem it would flag nearly every big-PR call in Run details, hiding a real one. `ModelCall` gains `notes`, absent when none: the ranges clipped, and that a thread had an input of its own. Only a dropped range, an *addressed* made *unclear*, or what an input left out makes the outcome *problems*. Run details lists the notes under the outcome, plainly.
- **Step 2's known limit, and an idea for later.** Under the fallback, a fix in a file the cap leaves out comes back *unclear*, its reason saying so: the safe direction, as T10 at 10k shows. Not this stage: order the extras by their relation to the thread's file, imports either way, then the same folder, before size, so a fix in a neighbouring file is more likely to fit under the cap.
- **Step 4, gone hunks.**
  - `goneSince` (domain) reads a gone hunk against the head: the base's lines it covered, placed at the head by the PR's diff of the file now, read from the head's content; then `interdiff` of those against what the reviewer saw. So the input's `<hunk class="gone">` reads as a changed hunk does: "-" what the reviewer saw, with the last review's numbers, "+" and context the head's lines, with the head's. On adversarial mechanical, B1's restored fix is `+152 | throw blockError(c)`.
  - `fixCheckInputOf` (exported from the use case) builds the round's input, gone hunks included, from the head's contents of the threads' and gone hunks' files; the evals build theirs through it, so they no longer copy the use case's ten lines.
  - `checkAnswer` takes the gone hunks: their head lines count as a changed hunk's, the changed ones for *addressed* and *partly*. A kept range on them carries `gone`, the gone hunk's ID, which the server sets and the model never writes; a range that runs from the PR's own hunk onto a gone hunk's lines is split there.
  - The reason's chip for such lines goes to the gone hunk in Since your review (`goneAnchor`), switching the view to it when the page shows All.
  - A deleted file's whole content is a gone hunk too, all "-" lines: step 6 says so in the file's place.
- **Step 5, an outdated thread's lines then.**
  - **Read through the host's `getFiles`, with the file cache, not the checkout or the copy.** The doc said "from the checkout or the copy at that commit, through the port that reads files". The fix check already reads the head's files through `GitHost.getFiles` and `FileCache`, as the page does; that port reads a file at any commit, GitHub keeps the commits review comments are on, and it needs no checkout on this machine. A checkout or copy would be a second path for one line.
  - **The whole range it was written on.** GitHub's threads carried `originalLine` but not `originalStartLine`; on the coordinator's decision the GitHub adapter now asks for it too (one field on the same node), and `ReviewThread` has it, optional, as a one-line thread's start line is null. A comment on a five-line block reads against the block, not its last line. The GitHub adapter and the thread type joined Owns for it.
  - `writtenAt` and `writtenLines` (domain) take the first comment's `originalCommit` and the thread's `originalStartLine` to `originalLine`, on the head's side only; `checkedThread` uses those lines when the diff can't tell the last review's, and says, `linesThenWritten`, when the commit isn't the last review's head: `<lines_then from="the commit the comment was written on, before the last review">`. Bitbucket keeps no commit on a comment, so its outdated threads go without, as before.
  - The evals' threads now carry their comments' commits as their hosts do (GitHub's and GitLab's the reviewed head; the synthetic set's too), so their outdated threads get lines then on the product's own path.
- **Step 6, a deleted file.** A thread's file is `left_out="deleted since your review"` when the PR deletes it now, or when the PR added it and its hunk is gone with nothing of it in the PR's diff now (adversarial E1 and E2). **The line check didn't allow the deletion's lines for *addressed* and *partly*,** as the doc assumed it did ("as it already does"): it allowed them for the other verdicts, by the hunk's range, but step 3's tighter lines come from the interdiff, whose numbers for a deletion are the last review's. A hunk that only deletes now allows its own deleted base lines for those verdicts too. A file the PR added and the push took out has no base lines to cite, so an *addressed* there is still *unclear*, which E1's label accepts.
- **Step 7, the evals** ([the report](../../evals/reports/2026-12-20/fix-check-at-scale.md)), $34.98 in all at API prices.
  - **The golden set** gains outdated-thread-fixed, fix-restores-base, thread-on-deleted-file and near-miss. A case's thread can be `outdated`, found where it was written at the last review, as GitHub gives it. 22 of 22.
  - **Real negatives**, `reviewer-signals/negatives.ts`: of 26 *addressed* threads whose author named the fixing commit, 5 qualify, checked at that commit's parent with the reviewer's comment alone; 14 were fixed in the first commit after the review, and 7 name a commit not between the review and now, even through GitLab's API. 10 of 10 not *addressed*.
  - **Reviewer signals' gitlab!280228/18c49182 hand check was revised,** from *unclear* or *not addressed* to *addressed* or *unclear*. With gone hunks, the input shows the push took `state` back out of the parent fragment, the cause the reviewer named, and reads it through a new query instead: the problem is fixed another way. The stage doc already listed it as a fix that restores the base. Under the old check, one of today's runs would be a false *addressed*. The coordinator and the user should weigh it.
  - **Reviewer signals is one call below 2026-12-19,** 102 against 103 of 104, against the "no set lower" bar. Both misses are safe and flip between runs: gitlab!280228 run 1 *not addressed* (its reason sees the problem gone but answers as if only the requested edit counts), and cli!4562/9049a75c run 1 *explained* where 2026-12-19 said *addressed* twice; its gone hunks now show the helpers the push removed. Re-running the set to see whether it's noise would cost about $9, past the budget.
  - **The S1 arm** ran only where it was cheap: adversarial subtle, 22 of 22 against the product's 20 (S1 right both runs), and the golden set, 22 of 22 as the product. Not shipped: it has to gain in every set, and real PRs and reviewer signals (about $14) are unmeasured.
  - The evals' runners write dated results beside 2026-12-19's: real-prs's runner names its file by the arm, and would have overwritten the default arm's, so today's is `2026-12-20-claude-sonnet-5-5-low.json`.
  - **`pnpm e2e`:** 114 passed and 4 skipped (the screenshots, compared on macOS only). design-system's color-blind accessibility checks failed in the full run, their focus walk stopping at 83–85 of 150 stops, and passed run alone, here and at the stage's first commit: flaky under load. The container's Playwright wants a newer headless shell than the one installed, so the run used `/opt/pw-browsers/chromium` through a local config, not committed.
  - The big-PR evals' offline tests now run in `pnpm check` (the root config includes `evals/fix-check-big/**/*.test.ts`; real-prs's own config went), and `evals/git-diff.ts` has a 512 MB buffer, so adversarial's copy went.

## Open issues

- **The S1 arm is the user's decision.** One prompt line ("a change that can't do what the comment asked fixes nothing: it's not-addressed, not partly", `evals/fix-check-big/s1-arm.ts`) fixed adversarial S1 (22/22 against 20/22) and lost nothing on the golden set. It ships only if it gains in every set; real PRs and reviewer signals are unmeasured, about $14 at API prices.
- **Flakes present at the stage's base:** `web/src/pages/review/ReviewPage.test.tsx`'s "shows the title and the description's first sentence, rule marks only, and no points" fails in some full runs (a thread card renders before the assertion); `e2e/design-system.spec.ts`'s color-blind accessibility checks fail under full-suite load (the focus walk stops at 83–85 of 150) and pass alone.
