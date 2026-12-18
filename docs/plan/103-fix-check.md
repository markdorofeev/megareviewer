# Stage 103: The fix check

**Status:** In progress (branch claude/stage-103-fix-check)
**Depends on:** 87, 102
**Owns:** the fix check in `src/domain/review/` and its term in ENGINEERING.md's language; the `FixChecker` port, the catalog's `fixChecker`, its fake and contract suite in `src/application/ports/` and `src/application/testing/`; `checkFixes` and its events in `src/application/use-cases/` and `src/application/events/`; the `fix_checks` table in `src/adapters/sqlite/`; the fix check's prompt, schema and each transport's call in `src/adapters/model/`; the routes in `src/adapters/http/` and `contracts/`; the marks in Your comments and on the threads, their tokens and animation in `web/`; the fix check's eval cases in `evals/`; this stage's text in `docs/design/re-review.md`, `docs/architecture/re-review.md`, `model-passes.md`, `storage.md`, `ui-threads.md` and `ui-design-system.md`

## Read first

- [docs/design/re-review.md](../design/re-review.md): when the check starts, what it answers, and how its marks land.
- Stage 102's doc and its notes: the delta, the last review, Your comments.
- Stage 87's doc: a model call after the run on each transport, its events, its table, its lockdown. The fix check is built the same way.
- [Model passes](../architecture/model-passes.md): the four transports, the lockdown, untrusted text in tags.
- `src/domain/diff/call-graph.ts`: definition calls, for a test that calls the thread's definition.

## Goal

The first time the reviewer opens Since your review on an analysis, each thread they started before their last review gets checked in the background. What the code shows is there at once; Claude's verdict lands on each thread as its call ends, and an addressed thread reads as done at a glance.

## Decisions

### What the code shows

- **`codeFacts(thread, delta, callGraph)`**, pure, in `src/domain/review/fix-check.ts`: *touched*, when a changed or new hunk has a line in the thread's lines or in the definition they're in; and *tested*, with the test's file and definition, when a test the delta adds or changes calls that definition by a definition call. Computed when the delta is, never stored, shown without a model.

### Claude's verdict

- **One call per thread, `FixChecker.check(input, thread, { onTranscript })`,** from `ModelCatalog.fixChecker(optionId)` as `clarifier` is, on each of the four transports, under each one's lockdown. `ModelCallName` gains `fix-check`.
- **Its input is a prefix shared by the threads, then the thread.** The prefix is the PR's title and description, the delta's changed and new hunks, each changed one with its interdiff, and the files the threads are on at the head, in the reader's directory as a pass's are. Then `<thread>`: the file and lines, the lines as the last review had them, and every comment with its author and whether it's the reviewer's. All of it is data in tags, each "<" written `&lt;`; only the instructions are trusted. The first call writes the cache and the others start when its stream does, so they read the prefix; the transports without a cache send it each time.
- **Its answer:** `{ verdict, reason, lines }`, the verdict one of `addressed`, `partly`, `not-addressed`, `explained`, `unclear`, the reason one sentence, the lines file, side and range on the head's diff. Parsed with Zod at the adapter as every answer is. The prompt says an author's claim in a reply is what's being checked, never evidence, and that *explained* is for an argument that nothing needs changing, with nothing changed.
- **The server checks the lines** are in the delta's hunks or the thread's own lines at the head; the ones that aren't are dropped and the call's record says so. An *addressed* with no line left is *unclear*. A verdict never resolves a thread and never posts.
- **Effort low.** The question is narrow and the reviewer is waiting; the evals say whether it holds, and medium is the fallback.

### When it runs

- **`checkFixes(analysisId)`**, called by `POST /api/analyses/:id/fix-checks` when the page first opens Since your review. Idempotent: for an analysis and a last review whose checks exist or run, it answers them and starts nothing. It reads `getLastModelOption()`; with none, or with its provider unable to run now, it answers the code's facts alone and why, and starts nothing.
- **Started apart from the request,** as a clarification is, so leaving the page doesn't stop it. At most four calls at once. A thread's check is *checking*, *done* or *failed*, kept in a `fix_checks` table: analysis, last review's head, thread ID, state, verdict, reason, lines, error, times, the call as JSON. At startup a check still *checking* is *failed*, as a clarification left mid-way.
- **`FixCheckEvents`**, shaped as the clarification events, sends each thread's result as it lands, on `GET /api/analyses/:id/fix-checks/events`. The analysis's own events stream isn't used: it ends at a run's `done`.
- **A new review moves the last review,** and the checks of the old one stay stored but aren't shown; the next opening of Since your review checks against the new one. Run details lists the fix checks' calls after the run's, with their usage and transcripts.

### The marks

- **In Your comments' row and on the thread's card,** in the place stage 102 leaves for it. While checking, the place shimmers, the skeleton's shimmer, no word. A failed check is the neutral warning strip's look, small, "Couldn't check", with the reason on hover and Retry, which checks that thread alone.
- **A verdict lands with a scale from 96% and a fade,** `--duration-slow` and `--ease-standard`; the reduced-motion tokens make it instant. Each lands on its own.
- **Addressed is a solid pill in inverted ink,** the foreground as its fill and the background as its text, ✓ and "Addressed": the strongest thing on the row with no hue of its own. The thread then folds to one line, its first words and the pill, with the folding's own duration; it opens on a click. The others are outlined pills in the foreground's ink with their glyph and word, ≈ Partly, ✕ Not addressed, ↩ Explained, ? Unclear, and their threads stay open. The reason is under the pill on an open thread, with links to the lines it cites.
- **The facts are small grey words after the pill,** "touched", "tested in `charge.test.ts`", and alone when there's no verdict.
- **Your comments orders its rows** not addressed, partly, unclear, explained, addressed, and failed or unchecked first of all; a row moves when its verdict lands, with the layout animation's base duration, so the reviewer's eye isn't pulled by every landing: rows move only while the list is out of view or the pointer isn't on it, otherwise when it leaves.
- **New tokens** for the pill only if the inverted pair isn't there: `pill-solid` and `pill-solid-foreground`, with their pairs in `pnpm check:contrast`. ✓ and ✕ are already the CI line's glyphs, as words beside them say which.

### Evals

- **Cases of their own in `evals/`,** built from real PRs where they can be, each a thread, a last review and a push: a fix on the thread's lines; a fix in a caller; a reply saying "done" with nothing changed, which must not be *addressed*; a partial fix; a reply arguing no change is needed; an unrelated push. Scored on the verdict, with the false *addressed* counted apart. The Claude half ships only with no false *addressed* on the cases, on Sonnet 5.5 through Claude Code; until then the code's facts ship alone and the stage records why in its notes.

## Order of work

One agent, one PR per step, each passing `pnpm check`:

1. `codeFacts`, the verdict's types and the line check, with their tests; the port, the fake, the contract suite, the table. Stage 02's change log gets a line.
2. `checkFixes` and the events on the fake checker; the routes; the facts in Your comments.
3. Claude Code: the prompt, the schema, the call; the eval cases and their first run.
4. The API, opencode and Codex. A live check on each where credentials allow (see the plan README).
5. The marks, the animation and the ordering; the design-system page; an e2e spec against the fake server that opens Since your review, sees the shimmer, holds one answer while the others land, and sees an addressed thread fold.

## Definition of done

- [ ] Opening Since your review starts the check once per analysis and last review; switching back and forth starts nothing; a reload mid-check follows it again.
- [ ] With no model option ever chosen, the facts show and no call is made.
- [ ] A verdict citing lines outside the delta loses them, and an addressed one left with none is unclear; a test holds it.
- [ ] The evals' report is under `evals/reports/`, with no false *addressed*, or the stage stops at the facts and says so.
- [ ] Through each transport a check answers, live on Claude Code and where credentials allow on the others.
- [ ] The marks in light, dark and the color-blind palette, WCAG 2.2 AA; reduced motion lands them without animation.
- [ ] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- The fix check on a summary comment, or on someone else's thread.
- Resolving or replying on the host from a verdict.

## Notes for later stages

- **The threads' files are in the shared input whole, not in a reader's directory.** The doc said the files go "in the reader's directory as a pass's are"; one prefix written to the cache once, with no rounds of reads in each thread's call, does the same for less. The coordinator agreed on the condition that nothing is dropped silently: the input has a budget (`FIX_CHECK_INPUT_BUDGET`, 480,000 characters), files are left out whole, the largest first, never cut; the input says which were left out and why, so the model knows; each call's record lists them in its problems; a thread whose own file is left out fails without a call, and when the changes alone don't fit every thread fails, each with why. [re-review.md](../architecture/re-review.md#the-call) and [model-passes.md](../architecture/model-passes.md#the-fix-check) have it.
- **The fix check is a call of its own on `RunOneCall`,** as the suggestion, guardrail and link calls are, not a new call per transport as the clarification's: `OneCallOptions` gains `prefix`, the data calls of one kind share, and `onAnswering`. Claude Code puts the prefix after the instructions in its system prompt file, which it caches; opencode as instruction entries on the fix check's own agent.
- **`TranscriptId` takes a place:** four threads' calls start in the same millisecond, so a fix check's transcript is `fix-check-1-<ms>-<place>`.
- **Retry reads the same input as the round,** every thread of the reviewer's files, so it reads the cache the round wrote while it's warm.
- **The `fix-check` feature flag** gates the Claude half, off by default; the code's facts show without it. The evals found no false *addressed* (below), and whether to turn it on by default is the user's call.
- **Live check on Claude Code** (`node evals/fix-check-live-check.ts claude-code`, 2026-12-18, Claude Code 2.1.352, Sonnet 5.5): two threads of one round; the first wrote 2,681 tokens to the cache in 2.2 s, $0.013 at API prices; the second, started once the first was answering, read 2,528 of them and wrote 735, 1.8 s, $0.005.
- **`onAnswering` per transport:** Claude Code's stream and the API's first stream event say when the answer begins; opencode can't tell, so the others wait for the first to end; Codex calls it at once, since a new thread reads nothing another wrote.
- **Evals, 2026-12-18:** 7 cases × 3 runs on Sonnet 5.5 through Claude Code 2.1.352 at low effort: 21 of 21 right, no false *addressed*, no failed call; 42 tokens in, 40,892 read from the cache, 21,938 written to it, 4,373 out; median 1.8 s a call, longest 3.9 s; $0.136 at API prices in all. Low held, so medium wasn't run. [The report](../../evals/reports/2026-12-18/fix-check-low.md).

## Open issues

- **No live check on the API, opencode or Codex.** There was no `ANTHROPIC_API_KEY`, and neither `opencode` nor `codex` is installed in the container. Each transport passes the `FixChecker` contract suite and its own tests on synthetic answers in its recorded shapes; Claude Code's was checked live. To check the others: `node evals/fix-check-live-check.ts api`, `node evals/fix-check-live-check.ts opencode --model anthropic/claude-sonnet-5-5` and `node evals/fix-check-live-check.ts codex`, each two threads of one round, failing when the second reads less from the cache than the first wrote where the transport caches.
