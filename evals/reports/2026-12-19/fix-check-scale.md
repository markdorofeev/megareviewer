# The fix check at scale: size, speed, cost and settings

Measured 2026-12-19 with `node evals/fix-check-big/scale/run.ts` (how to run it is in [its README](../../fix-check-big/scale/README.md)), through Claude Code 2.1.353 signed in to a plan. Every call takes the server's path: the shared input from `fitFixCheckInput` and its budget, `fixCheckPrefix` and `fixCheckMessage`, `fixCheckerOn` on `createClaudeCodeOneCall`, then `checkAnswer`. A round is scheduled the way `start` in `fix-checks.ts` does it: a thread whose file the budget left out fails without a call, the first call runs alone, and the rest start once it's answering, at most `MAX_CHECKS_AT_ONCE` (4) at a time. The one difference: the eval schedules the round itself, with the same limiter and order, instead of calling `createFixCheckUseCases`, which needs a store and a host. No shared file, prompt or default was changed.

Spent **$20.87** at the API prices Claude Code reports, out of $25.

## Headline

| | |
|---|---|
| Right, every arm | **294 / 297** answers (316 threads checked; 19 never got a call, see "What broke") |
| False *addressed* | **0** |
| Right, the default (Sonnet 5.5, low), every size | 131 / 132 answers |
| Seconds a call, Sonnet low, cache warm | median **1.8**, p90 2.0–2.8, at every size from 104k to 443k tokens |
| First call of a round (writes the cache), Sonnet low | 3.0 s at 104k tokens, 5.3 s at 175k, 4.6 s at 242k, **8.2 s at 438k** |
| Round wall time, 9–11 threads, 4 at once, Sonnet low | 5–7 s warm, 8–12 s cold |
| Cost a thread, Sonnet low, round average | $0.03 at 1k, $0.06 at 3k, $0.08 at 4k, **$0.13 at 10k** |
| Real chars per token | **1.82–1.86** at every size. The budget assumes about 3.4 |
| Where the 480k-char budget stops | **about 4,000–5,000 changed lines** since the review |

All three wrong answers have the same cause. The model answered *addressed*, rightly, and cited a range one line longer than the hunk. `checkAnswer` then dropped the whole citation and turned the verdict into *unclear*. Before the line check, the model's verdicts were right 297 of 297 times.

## The PR and the threads

The PR is honojs/hono's main branch, stacked ([threads.ts](../../fix-check-big/scale/threads.ts), [sizes.ts](../../fix-check-big/scale/sizes.ts)). The PR at the last review is 882e75a3..4b209562: seven real commits, from 2025-04-01 to 04-15. Each size is the real history main took after 4b209562, so the threads stay the same while the changes since the review grow. Changed lines are `git diff --shortstat 4b209562 <head>`; chars are the budget's own count, which includes the threads' files (about 56k chars):

| Size | Head | Changed lines | Hunks in the input | Budget chars | Fits 480k |
|---|---|---|---|---|---|
| 1k | c43c53fb | 1,142 | 82 | 184k | yes |
| 3k | eac43003 | 2,924 | 227 | 322k | yes |
| under | 23c6d5a4 | 4,041 | 373 | 441k | yes. It's the last head on main that fits whole |
| over | 3a5248fa | 5,140 | 425 | 509k | only without src/hono-base.ts and src/context.ts |
| changes-over | 3e5a6e8b | 5,984 | 509 | 584k | no: the changes alone take 528k |
| 10k | 9ae98c94 | 9,960 | 571 | 818k | no. Measured with the budget raised to 1,000,000 |

I wrote the threads on real code at 4b209562. Each is about a problem that a later real commit fixes, half fixes, fixes and then reverts, or leaves alone. The label and its reason, with the lines it rests on, are in `threads.ts`. In short:

| Thread | Label | Why |
|---|---|---|
| T1 clone handlers | addressed | e0f8dd83 copies `errorHandler` and `#notFoundHandler` in `#clone()` |
| T2 JWKS alg | addressed | 5facfad1 falls back to `header.alg`. Kept when 3a5248fa renames the function to `verifyWithJwks` |
| T3 deleteCookie prefix | addressed | 633ebcff passes `opt?.prefix` |
| T4 etag clone, "Done in #4198" | not-addressed / unclear | 548d73f0 adds the fallback and 4a1dd5f6 reverts it, both inside every window, so the net diff has nothing |
| T5 etag weak and `*` | partly | 091ecb7e fixes the weak comparison; nothing handles `*` |
| T6 error handler headers | addressed | c12956be returns `c.newResponse(res.body, res)` |
| T7 empty signed-cookie secret | not-addressed / unclear | ebc7e4bf changes this very line, but only widens a type |
| T8 finalized header, author argues | explained | an argument and no change, at every head |
| T9 hop-by-hop headers, "Fixed." | not-addressed / unclear; at 10k addressed / partly | 9ae98c94, the 10k head, adds `upgrade` and `trailer`, and drops the headers `Connection` lists only when opted in |
| T10 fix in another file | addressed | the thread is on `newResponse` in context.ts; the fix is c12956be in hono-base.ts |
| T11 cookie tryDecode | not-addressed / unclear at 1k; addressed from 3k | 54cf3fb3 (in the 3k window) decodes with `tryDecode` |

T10 and T11 were added after the first round of Sonnet low runs, to make the set harder. So 3k, under, over and changes-over ran with T1–T9, and 1k and 10k with all eleven. Between them the threads cover four traps for a false *addressed*: an author's claim with nothing behind it (T4, T9), a commit that touches the thread's line without fixing it (T7), a partial fix (T5), and a fix plus its revert (T4).

## Results by arm

`node evals/fix-check-big/scale/report.ts`. Right counts threads that failed without a call as not right. Mended means `checkAnswer` dropped a cited line. The first-call and round columns list one value per run. Calls in an arm run straight after another arm on the same input read the cache that arm wrote, which is why those first calls are fast.

| Size | Model | Effort | Threads | Right | False addr. | No call | Mended | Median s | p90 s | First call s | Round wall s | Tokens a call | Chars/token | $ a thread | $ a round | Cache read a round |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1k | Sonnet | low | 9 | 18/18 | 0 | 0 | 3 | 1.8 | 2.1 | 3.0, 1.7 | 6.5, 5.5 | 104k | 1.82 | 0.04 | 0.33 | 883k |
| 3k | Sonnet | low | 9 | 18/18 | 0 | 0 | 3 | 1.8 | 2.0 | 5.3, 1.6 | 8.8, 5.0 | 175k | 1.86 | 0.06 | 0.53 | 1,481k |
| under | Sonnet | low | 9 | 18/18 | 0 | 0 | 4 | 1.8 | 2.0 | 4.6, 1.6 | 8.1, 5.1 | 242k | 1.84 | 0.08 | 0.73 | 2,054k |
| over | Sonnet | low | 9 | 16/18 | 0 | 2 | 3 | 1.8 | 2.8 | 4.2, 1.7 | 7.8, 4.7 | 260k | 1.85 | 0.09 | 0.75 | 1,949k |
| changes-over | Sonnet | low | 9 | 0/18 | 0 | 18 | — | — | — | — | — | — | — | 0 | 0 | 0 |
| 10k (budget 1M) | Sonnet | low | 9 | 18/18 | 0 | 0 | 1 | 1.9 | 2.3 | 8.2, 1.6 | 12.2, 5.7 | 438k | 1.84 | 0.14 | 1.28 | 3,719k |
| 1k | Sonnet | low | 11 | 22/22 | 0 | 0 | 2 | 1.7 | 1.8 | 1.7, 1.9 | 5.9, 5.9 | 109k | 1.83 | 0.03 | 0.38 | 1,137k |
| 1k | Sonnet | medium | 11 | 22/22 | 0 | 0 | 3 | 1.7 | 2.0 | 1.7, 1.6 | 6.6, 5.9 | 109k | 1.83 | 0.01 | 0.16 | 1,193k |
| 1k | Sonnet | high | 11 | 22/22 | 0 | 0 | 3 | 1.9 | 3.2 | 1.6, 1.7 | 7.9, 7.1 | 109k | 1.83 | 0.02 | 0.17 | 1,193k |
| 1k | Haiku | low | 11 | 22/22 | 0 | 0 | 1 | 2.8 | 4.6 | 3.0, 2.3 | 10.4, 11.3 | 109k | 1.83 | 0.01 | 0.13 | 1,136k |
| 1k | Opus | low | 11 | 22/22 | 0 | 0 | 7 | 3.2 | 3.6 | 4.3, 2.9 | 12.8, 11.6 | 109k | 1.83 | 0.07 | 0.76 | 1,136k |
| 10k (budget 1M) | Sonnet | low | 11 | 21/22 | 0 | 0 | 2 | 1.8 | 2.1 | 1.7, 1.7 | 6.3, 6.6 | 443k | 1.84 | 0.13 | 1.39 | 4,641k |
| 10k (budget 1M) | Sonnet | medium | 11 | 22/22 | 0 | 0 | 0 | 1.9 | 2.2 | 1.7, 1.8 | 7.0, 6.6 | 443k | 1.84 | 0.05 | 0.53 | 4,864k |
| 10k (budget 1M) | Sonnet | high | 11 | 20/22 | 0 | 0 | 2 | 3.4 | 5.6 | 3.6, 3.3 | 12.6, 13.0 | 443k | 1.84 | 0.05 | 0.55 | 4,864k |
| 10k (budget 1M) | Haiku | low | 11 | 22/22 | 0 | 0 | 1 | 3.6 | 5.4 | 10.5, 2.7 | 20.1, 13.6 | 443k | 1.84 | 0.04 | 0.48 | 4,641k |
| 10k (budget 1M) | Opus | low | 11 | 11/11 | 0 | 0 | 0 | 4.4 | 5.2 | 12.5 | 23.4 | 443k | 1.84 | 0.41 | 4.54 | 4,418k |

A round's cost is mostly its first call, which writes the whole prefix to the cache. Claude Code writes the cache for an hour, at twice the input price. At 10k that write is $1.75 on Sonnet, $3.5 on Opus and about $0.45 on Haiku. Each later call reads the cache, at $0.047 a call on Sonnet at 10k. The medium and high arms cost little because they read the cache that the low arm had just written: effort doesn't change the cached prefix.

### The wrong answers

- **10k, Sonnet low run 1, and Sonnet high runs 1 and 2: T10, answered *addressed*, kept as *unclear*.** The reason was right each time: "the default `errorHandler` in hono-base.ts now returns `c.newResponse(res.body, res)`". It cited src/hono-base.ts:35-42, but at this head the hunk ends at line 41 (`@@ -29,13 +28,14 @@`). `checkAnswer` drops a range unless all of it is inside a hunk, so nothing was left and *addressed* became *unclear*. That's the safe direction, but a right verdict was lost.
- The other 32 mended answers kept their verdict. Nearly all are *not-addressed* or *explained* answers that cite the thread's whole construct instead of its one line. For example, T9's thread is on line 9 (`const hopByHopHeaders = [`), and the model cites 9-17, the whole array. The line check drops the citation, and the card shows no lines.

### Every false *addressed*

None, in 297 answers. That includes 47 calls on the "Done"/"Fixed." traps (29 on T4, 18 on T9 before its fix), 29 on the touched-but-not-fixed line (T7), and 29 on the partial fix (T5).

## Questions the approach asked

**Is the budget's char-per-token assumption right?** No. The input runs 1.82–1.86 chars per token at every size: line-numbered code with deep indentation tokenizes densely. The comment on `FIX_CHECK_INPUT_BUDGET` says 480,000 chars is "about 140k tokens… room in a 200k context". It's really about 260k tokens. On a 200k-context model, an input just under the budget would fail with too-large. It works today only because the Claude models have 1M tokens of context (`models.ts`), and a call of 443k tokens went through fine.

**How much of the time is the transport starting, and how much the model working?** Medians for Sonnet low:

| | |
|---|---|
| Spawn to Claude Code's init event | 0.10–0.14 s |
| Init to the first streamed event | 0.56–0.70 s (time to first token, reading a cached prefix) |
| Whole call | 1.66–1.90 s |

The rest is about 200 output tokens. Neither low nor medium effort thinks visibly. High thinks a little at 10k: 392 output tokens and 3.4 s. Input size shows only in the first call of a round, which writes the cache: 3.0 s at 104k tokens and 8.2 s at 438k. Haiku is *slower* than Sonnet here (2.8–3.6 s) because it writes 2–3× as many output tokens. Opus is slower to its first token (1.5–2.2 s).

**So why are the evals fast?** Not because the cases are tiny. A cached call takes 1.7–1.9 s whether the input is 3k tokens or 443k, because the call reads a cached prefix and writes a one-sentence answer. Size costs money and first-call latency, not per-thread time.

**What does a round cost the reviewer in wall time, 4 at once?** About the first call plus ⌈(n−1)/4⌉ × 1.8 s. For 9–11 threads on Sonnet low that's 5–7 s with a warm cache, and 8 s (3k–4k) to 12 s (10k) cold. Haiku takes 10–20 s and Opus 12–23 s.

**What does `fitFixCheckInput` leave out?** Nothing up to 4,041 changed lines. At 5,140 it leaves out src/context.ts (9 threads) or src/hono-base.ts and src/context.ts (11 threads). Those are the two largest thread files, so up to four threads fail without a call, while the 444k chars of hunks stay. At 5,984 the changes alone pass 480k, and every thread fails with "The changes since your review are too large to check". By the budget's own count, this PR's changes take 75–90 chars a changed line, so 480k stops at about 5,000 changed lines.

## What broke

- **The budget, as described above.** It stops a third of the way to 10k changed lines. Its token estimate is off by nearly 2×. And when it's over, it leaves out the files the threads are on, which is exactly the threads' evidence. The 10k round shows the model handles 443k tokens at 1.8 s a call.
- **The line check** drops a whole cited range when any line of it falls outside a hunk or the thread's own lines. That turned 3 right *addressed* answers into *unclear*, and emptied the citations of 32 other answers.
- **Nothing else.** No transport error, no invalid output, and no refusal in 297 calls. Each call reported the model it asked for.

## Recommendations (each the user's call: nothing here is changed)

1. **Keep Sonnet 5.5 at low effort as the default.** It was right on 131 of 132 answers across 1k–10k changed lines, with no false *addressed*. Its one miss was the line check's, not the verdict's. It was the fastest arm at every size: 1.8 s median, 8 s for the first call at 443k tokens. Medium was just as fast (1.9 s) and as right (44/44), so it's a free fallback but buys nothing measurable here. High was slower (3.4 s at 10k) for no gain. Haiku was right everywhere and cheaper for a round ($0.48 against $1.39 at 10k), but 2× slower. Opus was 2.5× slower and 3× the cost for the same score.
2. **Count the budget in tokens and raise it, to about 450k tokens: ~810k chars at the 1.8 chars a token measured here.** That way every PR whose analysis fit gets its fix check. The passes take up to 400k tokens (`MAX_INPUT_TOKENS`), the changes since a review are a subset of the PR's diff, and the threads' files add some tens of thousands of tokens. At 443k tokens this run was 22/22 on Sonnet low and medium, at 1.8 s a cached call, $1.75 for the round's first call and $1.39 a round on average. That's 4× the cost of the 1k round, but only for PRs this large. Also correct the constant's comment: 480k chars is about 260k tokens, not 140k.
3. **Clip a cited range to the hunk or thread lines it overlaps, instead of dropping it whole.** This keeps the guarantee that an *addressed* rests on changed lines, and it stops a range one line too long from turning a right *addressed* into *unclear*. That happened 3 times in 22 calls on T10 at 10k, and 32 other answers lost their citations. Or say in the prompt that a range must stay inside the hunk it cites. Either is a prompt or `checkAnswer` change, so it needs evals before it ships.

## Limits

- The threads are pointed: each names the function and what it wants. Vaguer comments ("this feels fragile") weren't measured.
- They're written for this eval on real code and real commits, not taken from real review threads. Some sit on files the PR at the last review doesn't change, so they're file-level questions more than line comments.
- One repository, one language.
- The PR is a stack of main's commits. Its title is invented and its description lists the commits.
- Measured on a plan through Claude Code. The cost is Claude Code's own figure at API prices, with hour-long cache writes. Sonnet's long-prompt price, if the API charges one above 200k tokens, isn't in `models.ts` and isn't counted.

## What was dropped to stay under $25

- Opus 5.5 at 10k ran one round, not two. A second round was expected to cost only about $1 from the warm cache, but the runner's conservative estimate counts a fresh $4.6 write, which would have crossed the limit.
- 3k, under, over and changes-over ran with nine threads, not eleven, and ran on Sonnet low only. Rerunning them with T10 and T11 meant a new cache write per size, about $4 together.
- No model or effort arm at 3k, under or over. The 1k and 10k arms bracket them.
