# Stage 103: The fix check

**Status:** Done (branch claude/stage-103-fix-check, no PR: 013a785, 68e5a62, 46a61c3, 1baa510, 82b7e7b, 686598c and the one that sets this)
**Depends on:** 87, 102
**Owns:** the fix check in `src/domain/review/` and its term in ENGINEERING.md's language; the `FixChecker` port, the catalog's `fixChecker`, its fake and contract suite in `src/application/ports/` and `src/application/testing/`; `checkFixes` and its events in `src/application/use-cases/` and `src/application/events/`; the `fix_checks` table in `src/adapters/sqlite/`; the fix check's prompt, schema and each transport's call in `src/adapters/model/`; the routes in `src/adapters/http/` and `contracts/`; the marks on the threads, their tokens and animation in `web/`; the fix check's eval cases in `evals/`; this stage's text in `docs/design/re-review.md`, `docs/architecture/re-review.md`, `model-passes.md`, `storage.md`, `ui-threads.md` and `ui-design-system.md`

## Read first

- [docs/design/re-review.md](../design/re-review.md): when the check starts, what it answers, and how its marks land.
- Stage 102's doc and its notes: the delta, the last review, the reviewer's threads in the view.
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

- **On the thread's card, first in its header.** (Your comments' row was a place for it too, until the list was taken out: see Notes.) While checking, the place shimmers, the skeleton's shimmer, no word. A failed check is the neutral warning strip's look, small, "Couldn't check", with the reason on hover and Retry, which checks that thread alone.
- **A verdict lands with a scale from 96% and a fade,** `--duration-slow` and `--ease-standard`; the reduced-motion tokens make it instant. Each lands on its own.
- **Addressed is a solid pill in inverted ink,** the foreground as its fill and the background as its text, ✓ and "Addressed": the strongest thing on the card with no hue of its own. The thread then folds to one line, its first words and the pill, with the folding's own duration; it opens on a click. The others are outlined pills in the foreground's ink with their glyph and word, ≈ Partly, ✕ Not addressed, ↩ Explained, ? Unclear, and their threads stay open. The reason is under the pill on an open thread, with links to the lines it cites.
- **The facts are small grey words after the pill,** "touched", "tested in `charge.test.ts`", and alone when there's no verdict.
- **No order by verdict.** Your comments ordered its rows not addressed first and addressed last; with the list gone, the threads are in the tree's order like everything else in the view.
- **New tokens** for the pill only if the inverted pair isn't there: `pill-solid` and `pill-solid-foreground`, with their pairs in `pnpm check:contrast`. ✓ and ✕ are already the CI line's glyphs, as words beside them say which.

### Evals

- **Cases of their own in `evals/`,** built from real PRs where they can be, each a thread, a last review and a push: a fix on the thread's lines; a fix in a caller; a reply saying "done" with nothing changed, which must not be *addressed*; a partial fix; a reply arguing no change is needed; an unrelated push. Scored on the verdict, with the false *addressed* counted apart. The Claude half ships only with no false *addressed* on the cases, on Sonnet 5.5 through Claude Code; until then the code's facts ship alone and the stage records why in its notes.

## Order of work

One agent, one PR per step, each passing `pnpm check`:

1. `codeFacts`, the verdict's types and the line check, with their tests; the port, the fake, the contract suite, the table. Stage 02's change log gets a line.
2. `checkFixes` and the events on the fake checker; the routes; the facts on the threads (in Your comments, until it was taken out).
3. Claude Code: the prompt, the schema, the call; the eval cases and their first run.
4. The API, opencode and Codex. A live check on each where credentials allow (see the plan README).
5. The marks, the animation and the ordering (the ordering since taken out with Your comments); the design-system page; an e2e spec against the fake server that opens Since your review, sees the shimmer, holds one answer while the others land, and sees an addressed thread fold.

## Definition of done

- [x] Opening Since your review starts the check once per analysis and last review; switching back and forth starts nothing; a reload mid-check follows it again. `fix-checks.test.ts`, `ReviewPage.test.tsx` and the e2e spec in `since.spec.ts`.
- [x] With no model option ever chosen, the facts show and no call is made.
- [x] A verdict citing lines outside the delta loses them, and an addressed one left with none is unclear; a test holds it. `fix-check.test.ts`, and the use case's test through the fake checker.
- [x] The evals' report is under `evals/reports/`, with no false *addressed*: [fix-check-low.md](../../evals/reports/2026-12-18/fix-check-low.md), 21 of 21 right. The Claude half ships on, by the user's decision.
- [x] Through each transport a check answers, live on Claude Code and where credentials allow on the others. Live on Claude Code; the API, opencode and Codex by their contract suites and request tests, their live checks open (see Open issues).
- [x] The marks in light, dark and the color-blind palette, WCAG 2.2 AA; reduced motion lands them without animation. On the design-system page, by its accessibility checks in the four combinations, and seen in the browser; the landing's duration is 0 under reduced motion.
- [x] `pnpm check` and `pnpm e2e` pass, but for this container's `scripts/install.test.ts`, whose unwritable prefix root can write. `pnpm e2e`: 116 passed, the design-system screenshots skipped off macOS. `ReviewPage.test.tsx`'s "follows Claude's run in the bar" found two status regions once under the full parallel run, in step 3 before this stage's UI and again in step 5, and passes alone every time: a timing flake of that test's, not this stage's.

## Out of scope

- The fix check on a summary comment, or on someone else's thread.
- Resolving or replying on the host from a verdict.

## Notes for later stages

- **The threads' files are in the shared input whole, not in a reader's directory.** The doc said the files go "in the reader's directory as a pass's are"; one prefix written to the cache once, with no rounds of reads in each thread's call, does the same for less. The coordinator agreed on the condition that nothing is dropped silently: the input has a budget (`FIX_CHECK_INPUT_BUDGET`, 480,000 characters), files are left out whole, the largest first, never cut; the input says which were left out and why, so the model knows; each call's record lists them in its problems; a thread whose own file is left out fails without a call, and when the changes alone don't fit every thread fails, each with why. [re-review.md](../architecture/re-review.md#the-call) and [model-passes.md](../architecture/model-passes.md#the-fix-check) have it.
- **The fix check is a call of its own on `RunOneCall`,** as the suggestion, guardrail and link calls are, not a new call per transport as the clarification's: `OneCallOptions` gains `prefix`, the data calls of one kind share, and `onAnswering`. Claude Code puts the prefix after the instructions in its system prompt file, which it caches; opencode as instruction entries on the fix check's own agent.
- **`TranscriptId` takes a place:** four threads' calls start in the same millisecond, so a fix check's transcript is `fix-check-1-<ms>-<place>`.
- **Retry reads the same input as the round,** every thread of the reviewer's files, so it reads the cache the round wrote while it's warm.
- **No feature flag: the Claude half is on.** It was built behind a `fix-check` flag, off by default, until the evals had run. With no false *addressed* in [the report](../../evals/reports/2026-12-18/fix-check-low.md), 21 of 21 right, the user decided it ships on; and since ENGINEERING.md's feature flag is "off unless the reviewer turns it on", the flag was taken out rather than turned on by default. The check runs whenever the reviewer has a last model option whose provider can run now. [Re-review](../design/re-review.md) says why.
- **A folded *addressed* thread opens with one click, keyboard included, and stays open.** On by default, a wrong *addressed* must be easy to overrule: Show is a button in the card's one line, and once the reviewer opens it the page keeps it open, across a landing, a re-render and switching views (`unfolded` in `ReviewPage`); Hide folds it again. The e2e spec holds it.
- **Live check on Claude Code** (`node evals/fix-check-live-check.ts claude-code`, 2026-12-18, Claude Code 2.1.352, Sonnet 5.5): two threads of one round; the first wrote 2,681 tokens to the cache in 2.2 s, $0.013 at API prices; the second, started once the first was answering, read 2,528 of them and wrote 735, 1.8 s, $0.005.
- **`onAnswering` per transport:** Claude Code's stream and the API's first stream event say when the answer begins; opencode can't tell, so the others wait for the first to end; Codex calls it at once, since a new thread reads nothing another wrote.
- **Your comments was taken out, on the user's decision, after the stage was done:** "we don't need this extra section 'Your comments' on top". The threads are already in the view on their lines, and the list repeated them. `YourComments`, its test, its rows, the ordering by verdict (`fixOrder`, and `fixCheckRank` in the domain) and its demo went with it, and the contrast pairs only it used. The reviewer's threads stay in the view on their lines, as stage 102 keeps them; the mark, the shimmer, the landing, the *addressed* fold, "Couldn't check" and Retry stay first in each thread card's header; the check still starts when Since your review is first opened. The e2e spec finds the marks on the cards.
- **The landing's animation plays only for a check seen checking.** A verdict stored before the page came stands still, so a reload doesn't replay every landing.
- **A part draws again when a check on one of its threads starts or lands:** the map's `Stable` signature has each thread's check, as it has each point's state.
- **Run details lists the fix checks** after the questions, from the analysis view's `fixChecks` (every last review's) with the ones landed since over them. It's there only on an analysis a model ran on, as the questions are; a fix check on a PR with no run isn't listed anywhere but its thread.
- **The fake server** checks fixes too: `POST /__fake/fix-check-ready` records a model option, as a run would, `/reviewer-threads` adds three threads of the fixture's reviewer to small-feature, and `/hold-checks`, `/release-check { path }` and `/release-checks` hold the fake checker's calls and let them through by file.
- **The design-system screenshots** are compared on macOS only, so their baselines couldn't be updated here, as stage 102 found; the accessibility checks, the focus walk and reduced motion pass in all four combinations.
- **Evals, 2026-12-18:** 7 cases × 3 runs on Sonnet 5.5 through Claude Code 2.1.352 at low effort: 21 of 21 right, no false *addressed*, no failed call; 42 tokens in, 40,892 read from the cache, 21,938 written to it, 4,373 out; median 1.8 s a call, longest 3.9 s; $0.136 at API prices in all. Low held, so medium wasn't run. [The report](../../evals/reports/2026-12-18/fix-check-low.md).

## Open issues

- **No live check on the API, opencode or Codex.** There was no `ANTHROPIC_API_KEY`, and neither `opencode` nor `codex` is installed in the container. Each transport passes the `FixChecker` contract suite and its own tests on synthetic answers in its recorded shapes; Claude Code's was checked live. To check the others: `node evals/fix-check-live-check.ts api`, `node evals/fix-check-live-check.ts opencode --model anthropic/claude-sonnet-5-5` and `node evals/fix-check-live-check.ts codex`, each two threads of one round, failing when the second reads less from the cache than the first wrote where the transport caches.
