# Re-review

How Since your review is built: the last review, the delta, where the diff the reviewer saw comes from, the route, the page, and the fix check on the reviewer's threads. What it is and why is in [Re-review](../design/re-review.md).

## The last review

`LastReview` (`src/domain/review/last-review.ts`) is `{ headSha, at, source }`: the head the PR had when the reviewer submitted their newest review, when, and whether it came from a publication on this machine (`megareviewer`) or from the host (`host`). `lastReviewOf(local, host)` takes the newest by time, parsed rather than compared as text, since hosts and the store write fractions of a second differently. On a tie, which a review published here and read back from the host is, it's this machine's: its head is the analysis it was published from.

The publications on this machine are each analysis of the PR's (`listAnalysisIds`) with one, at that analysis's head and the receipt's `publishedAt`. The host's is read through a port of its own, `PullRequestHistory`:

- `lastReview(ref)`: the newest review the credentials' user submitted on the PR, with the head it was on, or none. It takes no user: each adapter asks who its credentials belong to, as `ReviewHistory` does.
- `diffAt(ref, { base, head })`: the PR's unified diff at a head it had, from the merge base of `base` and `head`.

Rejected: putting them on `GitHost`, which reads the PR as it is and publishes; and on `ReviewHistory`, which reads the reviewer's comments across a repository's PRs for preferences. The last opened analysis was rejected as the last review in the design: opening a PR isn't reviewing it.

**GitHub** (`src/adapters/github/pull-request-history.ts`) lists the PR's reviews and takes the user's newest by `submitted_at`, with its `commit_id`. A pending review has no `submitted_at` and isn't one; a dismissed one was submitted on its commit, and is. `diffAt` is the compare `base...head` as a diff, the same three-dot compare the PR's own diff is read with, so the hunks come out alike.

**Bitbucket** (`src/adapters/bitbucket/pull-request-history.ts`) keeps no commit on an approval or a comment. It reads the PR's `activity`, 50 entries a page: each `update` entry is a push, or another change to the PR, with the source commit it had then; the user's `approval`, `changes_requested` and `comment` entries are their acts. The last review's head is the newest update at or before the newest act. Bitbucket's docs give examples of `update`, `approval` and `comment`; `changes_requested` was read from a live answer. The activity names commits by 12 characters, so the commit is looked up for its full hash: in the PR's repository, then in the fork the update entry names, since a fork's commit isn't found by its short hash in the destination (atlassian/aws-s3-deploy#36). When the activity can't be read, the PR's commits' `date` stand for the pushes, the earliest a commit can have reached the PR, and the user's `participated_on` for their newest act. `diffAt` is the repository's `diff/head..base` with `topic`, which Bitbucket takes from the merge base, as the PR's own diff.

Both are retried after a network failure, as the hosts' other reads are.

## The diff the reviewer saw

In this order, stopping at the first that has it:

1. **A stored analysis at the last review's head,** at any pipeline version, whose collect stage is done: its files are the diff, and no request is made.
2. **The host's `diffAt`,** with the analysis's merge base as `base`. As long as the base branch wasn't rewritten, the merge base of today's base and the old head is the one the PR had then.
3. **A repository on this machine,** only when the host says the commit isn't found, as after a force-push its host collected: `lookUpCheckout` finds one with the head, and `CheckoutDiffs` runs `git diff base...head` in it, with the repository's own diff settings overridden (context, algorithm, prefixes, renames) so the hunks are a host's. It never fetches. The stage doc named megareviewer's own copy here, but a copy holds one commit, fetched with `--depth=1`, and has no merge base: it's the reviewer's clones that answer.

Anything else, or a diff that doesn't parse, is no delta: the server's log says why, the route answers none, and the page says nothing. All is whole without it.

## The delta

`deltaSince(lastReviewDiff, diff)` (`src/domain/diff/delta.ts`) answers each hunk of `diff` *seen*, *changed* or *new*, with the hunks of the last review its lines carry to, and the hunks of the last review that are *gone*. It's built on `carryPlace`, the matching drafts move with (see [Publishing](ui-publishing.md)), run in both directions, which needed it to follow a file back to its name before a rename.

- **Seen** needs all of: every line the hunk adds or removes carries to a line of the same kind and text in one hunk of the last review; every changed line of that hunk carries back into this one; and the two change the same lines between the same neighbouring lines (`shapeOf`). The third is stricter than the stage doc's rule: `carryPlace` takes a lone distinctive line for the same one wherever it is, so `+ audit(user);` moved from `a()` to `b()` read as seen. Line numbers don't count, so a hunk the base moved down is seen; a line the base changed right beside a change makes it changed.
- **New** is a hunk no line of which, context included, carries to a hunk of the last review. So a whitespace-only edit of a pure addition is changed, and reads against what the reviewer saw.
- **Changed** is everything else. A false *seen* hides code the reviewer didn't read, so whatever can't be told for certain is changed: a line found in two places, a hunk split in two or two joined, a removed line put back as an added one.
- **Gone** is a hunk of the last review no hunk reads against and none of whose changed lines carries forward.

`carryPlace` keeps what it builds from a file, its shown lines on each side and where each text is in them, with the parsed file (a `WeakMap`), since the delta carries every changed line both ways: one file of 3,000 changed lines in 100 hunks took 1.26 s when it was built per line, and takes 40 ms. The tests are adversarial, as the mechanical proofs' are: a dozen mutations of one hunk (an edited, re-indented, added, dropped or reordered line, a context line made a change, a neighbour edited, the added and removed lines swapped) none of which may be seen.

`interdiff(hunk, against)` is a changed hunk's new side against the new side of the last review's hunks its lines carry to, as a diff of its own: a longest common subsequence of the lines, old numbers at the last review's head and new ones at the PR's head now. Past 4 million line pairs it shows every line of both as changed rather than compute it. It compares new sides only: a line the PR now removes that it didn't before, or no longer removes, doesn't show in it. The hunk is still *changed*, since its removed lines don't all carry, and the diff against the base, one click away, shows the line.

`sinceLastReview(lastReview, lastReviewDiff, diff)` puts them together for the page, or none when every hunk is seen and none is gone: a rebase that changed nothing of the PR shows no switch.

## The use case and the route

`sinceLastReview(analysisId)` (`src/application/use-cases/since-last-review.ts`) reads the publications here and the host's last review, picks the newest, reads its diff and answers the delta, or none: no last review, the last review is the analysis's own head, the analysis hasn't collected its files yet, or nothing changed. A host that can't say the last review is logged and the publications here still count. The delta is kept in memory per analysis and last review, the 50 most recent; a review submitted since moves the last review, and the next read computes it again.

`GET /api/analyses/:id/delta` (`getSinceLastReview`) answers `{ delta }`: the last review, every hunk's ID and class with a changed one's interdiff, and the gone hunks with their file and lines. It isn't in the analysis view: the analysis is cached by head and pipeline version, and the last review moves without either. Rejected: adding it to the view, which would make an analysis's view depend on what the reviewer did since.

## The page

All in `web/src/pages/review/`:

- **The switch,** `SinceSwitch`, after the layouts' in the bar, in the Code layout only: All, and Since your review with its count of changed and new hunks. While the delta is read its place is kept, empty, when the analysis has another of the PR or a publication, so its arrival moves nothing; it comes in with `landing-fade-in` at the base duration, and goes when the delta is none. No key: it's pressed once a push.
- **Its look** is `ThumbTrack`'s, which the layouts' switch is built on too: a `muted` track with 3 px padding and no border, and under the option `aria-pressed` says is chosen a thumb in `card` with `shadow-sm` and a ring in `muted-foreground`, which is what meets 3:1 against the track, the thumb's fill alone being about 1.1:1. The options are the toggles they were, with their own fill, ring and shadow taken off and the track's text: `muted-foreground`, `foreground` when chosen, 14 px at 500. The thumb follows the chosen button by measuring it, on a `MutationObserver` of `aria-pressed` and a `ResizeObserver` for the words the bar drops below 1536px, and slides with `transition-[left,width]` in `--duration-base` and `--ease-standard`, which are 0 under reduced motion; it's put in place without sliding the first time. The count is a pill, `foreground` with `background` text, 12 px at 600, at least 18 px wide, hidden from screen readers, which hear the button's name, "Since your review, 1 change". `pnpm check:contrast` holds each pair: the options' text on the track and the thumb, the ring on the track, the pill's number, and the pill on the track and on the thumb. The rejected looks, a chip after a push, an on/off switch and a filter in the tree, are in the [design](../design/re-review.md).
- **The address.** `?view=since` is a fourth value of the layout's `view` parameter, meaning the Code layout in Since your review, so a reload and Back keep it; All writes `view=code`. A separate parameter was the other way, and would let the address name the tour and Since your review at once.
- **An address the view can't show** opens in All: `view=since` on a PR with no last review, or one whose delta is none, is the Code layout with every hunk.
- **A filter, not a page** (`since.ts`): the view's files are the map's with only the parts of the hunks it shows. The cards, the tree and its counts, the points the pager walks and the threads it walks are all the view's; Claude's points show when they rest on a shown hunk or on none. Threads are placed against every file, so a thread on a hunk the view leaves out isn't listed as one on no file. The files keep the tree's path order rather than putting changed hunks before new ones, so the tree and the cards agree.
- **The place.** Switching finds the part being read, as the file in view is found, a quarter down the window, and lands on it in the other view, else the nearest after it in reading order that the view shows, else the nearest before (`keepPlace`).
- **The reviewer's threads stay on their lines** (`yourThreads`, `threadHunks`): the threads whose first comment is the reviewer's and no newer than the last review. The hunk a thread is on is shown, marked seen; a thread the diff no longer places keeps its file's first hunk, so its card shows it under Earlier comments. Each card carries the thread's fix check (below). Your comments, a list of them above the code that stage 102 built and stage 103 ordered by verdict, was taken out on the user's decision: it repeated the threads the view already shows ([the design](../design/re-review.md)).
- **A changed hunk** has a row over it, in the hunk header's colors, with Changed and a two-way control in the diff view switch's look: against your last review, the default, or against the base. Against the last review it's drawn once, on its first part, as its interdiff, read-only since its lines aren't the PR's diff; threads and points still show on its new-side lines. A seen hunk the view shows has a row that says Seen. New hunks read as in All.
- **Gone hunks** (`GoneHunks`) close the view: each its file and the lines the last review had, read-only.

## The fix check

### What the code shows

`codeFacts(thread, delta, analysis)` (`src/domain/review/fix-check.ts`) is pure and computed with each answer, never stored:

- **Touched:** a change since the last review is on the thread's lines, or in a part of a definition the thread's lines are in. A change since the last review is a new hunk's added or removed line, or a line a changed hunk's interdiff adds or removes; a removed one stands at the head's line after it. The definition is a `DefinitionCalls` entry, with a name, whose parts hold the thread's lines; a definition's parts are where its lines are, so a change in another part of the same function counts.
- **Tested:** a `DefinitionCalls` entry in a test file, holding a part of a changed or new hunk, calls that definition. Its file and name are the answer. A test the reviewer already saw isn't one.
- A thread the diff no longer places is neither: there's nothing at the head to place it against.

### The call

One call per thread, `FixChecker.check(input, thread, options)`, from `ModelCatalog.fixChecker(optionId)`. `FixCheckInput` is what every thread's call shares, first: the PR's title and description, the delta's changed and new hunks, each changed one with its interdiff, its gone hunks, and the files the threads are on at the head (`fixCheckInputOf`). **A gone hunk** is read against the head (`goneSince`): what the reviewer saw there, "-" with the last review's numbers, against the head's lines in its place now, "+" and context with the head's numbers, found by placing the base's lines it covered through the PR's diff of the file now. A fix that puts the base's code back leaves the PR no hunk there, so without it the model saw the fix only in the file given whole, and the line check allowed no line of it: a right *addressed* came back *unclear* 4 times in the adversarial set and once each in real-prs and reviewer-signals. Giving the model the author's push as its own diff fixed those, but across a rebase it twice credited the author with a fix the base branch brought. `CheckedThread` is the thread: its file, side and lines at the head, its lines as the last review had them (`linesThen`, from the changed hunk's interdiff: the lines the reviewer saw there, with those it removed beside them), and every comment with its author and whether it's the reviewer's. The answer is `{ verdict, reason, lines }`.

**The threads' files go whole into the shared input,** not into a reader's directory as a pass's harness does: the input is written to the cache once, and no thread's call spends rounds reading. Nothing is cut or dropped silently: `planFixChecks` gives each thread its input by the checker's own count of the prompt against its model's window (`FixChecker.fits`):

1. **The shared input,** when the checker holds it with the thread: one prefix, cached for the round.
2. **Otherwise one of its own:** its file whole and the changes since the review on that file, up to the window, then the changes on other files, smallest first, while the input stays within 60k tokens (`OWN_INPUT_TOKENS`): filled to a 400k window, each such thread would write a cache of its own, $1.39 and 8 s a thread on the adversarial re-indent, against $0.21 and 2–3.5 s capped, all right either way. A file's changes are in whole or left out, and the input names those left out, `<hunk file="…" left_out="too large for the model's context">`, as it names a file left out, so the model knows a fix there is unseen. When its file doesn't fit beside its changes, the file is left out and says so. The call's record notes it had an input of its own, and lists what was left out among its problems, which Run details shows. It shares no cache, so it starts at once, beside the round.
3. **None,** when even the changes on its own file don't fit: it fails without a call, "The changes since your review on its file, … are too large to check".

Before, a shared input past the limit left out the largest files, which are the threads' own, so those threads failed without a call, and when the changes alone didn't fit every thread failed: a push that re-indents the codebase, or one generated file of 500k characters, was enough. Leaving out mechanical hunks first didn't help, since no proof covers re-indentation, by design; cutting a file in the middle hides lines from the model ([adversarial](../../evals/reports/2026-12-19/fix-check-adversarial.md)). An input of its own costs its thread a cache write of its own. How each transport sends it is in [Model passes](model-passes.md#the-fix-check).

`checkAnswer` keeps each range a verdict cites as its overlap with the lines it may rest on, in pieces where it spans gaps; a range that overlaps nothing is dropped. Each drop is named in the call's problems, and the call's outcome is *problems*; each clip is named in its notes, which Run details lists as they are, and leaves the outcome alone: it's the server reading an answer, and on a big PR it's most calls. *Addressed* and *partly* say something changed, so they rest on the lines the changes since the review added or removed, a removed line at the head's line beside it: in a PR of new files a hunk is the whole file, and its whole range would let any line through. The other verdicts rest on the changed and new hunks' whole ranges, on either side, under a renamed file's old name too, and on the thread's own lines at the head. A gone hunk's head lines count as a changed hunk's; a range kept on them carries the gone hunk's ID, `gone`, and its chip on the thread's card goes to that hunk in Since your review. Dropping a range whole, the first shape, lost the lines one line past a hunk: at 10k changed lines it turned 3 right *addressed* answers into *unclear* and emptied 32 others' citations; replayed on those answers, clipping kept all but 2 ranges and every verdict right ([scale](../../evals/reports/2026-12-19/fix-check-scale.md), `evals/fix-check-big/scale/replay-lines.ts`). An *addressed* left with no line is *unclear*: the server can't show what it rests on, and a false *addressed* hides an open problem. An *explained* needs no line: it's an argument that nothing needed changing.

### When it runs

`checkFixes(analysisId)` (`src/application/use-cases/fix-checks.ts`), from `POST /api/analyses/:id/fix-checks`:

1. Reads the delta through `sinceLastReview`, the threads and the current user from the host, and keeps the threads whose first comment is the reviewer's and no later than the last review (`threadsToCheck`).
2. Answers each thread's facts and its stored check for the analysis and the last review's head. A thread with a check, running, done or failed, starts nothing: switching back and forth, and a reload, start nothing. A failed check starts again only from Retry, `POST /api/analyses/:id/fix-checks/:threadId` (`recheckFix`), which checks that thread alone, and refuses one being checked.
3. For the threads without one, reads the checker: `getLastModelOption()`, that option available now, and its provider's checker. Without any of them, the answer is the facts alone and `unchecked`, why. No other option is tried: the check isn't run behind the reviewer's back on a model they didn't choose.
4. Writes each thread's check as *checking* and starts the calls apart from the request, so leaving the page doesn't stop them. At most four calls run at once, across analyses. The first writes the shared input to the cache, and the others start once it's answering (`onAnswering`), or once it ends on a transport that can't tell.
5. Each call's end is checked by `checkAnswer`, written to `fix_checks` with its model call and transcript, and sent on the analysis's `FixCheckEvents`; once none runs, `idle` is sent.

At startup a check still *checking* is *failed*, "megareviewer stopped before the check ended: check again", as a clarification left answering.

`GET /api/analyses/:id/fix-checks/events` sends `check` for each check of the current last review as stored, then each one as it starts or lands, then `idle` once none runs, and ends. It takes the token in the query, as the other events routes do. The analysis's own events stream isn't used: it follows a run and ends at its `done`.

A call's transcript is named by its pass, attempt and start as every call's is, with its place among the calls started together after it, `fix-check-1-<start>-2`: four threads' calls start in the same millisecond.

A new review moves the last review: the checks of the old one stay in the table, keyed by its head, and aren't answered; the next opening of Since your review checks against the new one.

### The page

`useFixChecks(analysisId, open)` asks `checkFixes` the first time Since your review is shown on the analysis, and follows the events while a check runs. A lost stream asks again, which starts nothing the server has.

- **The mark** (`FixMark`, `web/src/pages/review/FixMark.tsx`) is first in the thread card's header. While checking, a pill-sized `muted` skeleton pulses, with "Checking" for screen readers only. A failed check is the neutral warning strip, small, ⓘ "Couldn't check", its reason in a tooltip on hover and focus, and Retry beside it, which calls `recheckFix`. A verdict is a pill with its glyph and word: *addressed* solid, `foreground` with `background` text, the strongest thing on the card; the others outlined in `foreground`. No new tokens: the inverted pair is the count pill's, and `pnpm check:contrast` holds each pill on a thread, the strip, and the facts.
- **A verdict lands** with `.fix-landed`, a scale from 96% and a fade over `--duration-slow` and `--ease-standard`, which reduced motion makes 0. A mark lands only when it was seen checking: one already done when the page came stands still.
- **The facts** (`Facts`, beside `FixMark`) follow the mark as small grey words, "touched" and "tested in `file`", and stand alone without a check.
- **On the thread's card** (`ReviewThreadView`'s `fix`), the mark and the facts lead the header, and the reason is under it with a chip for each line range it cites, which goes to its part. An *addressed* thread folds to one line, the mark, the facts and its first words, with Show to open it, as a resolved one does; it folds when the verdict lands too, the card's height sliding over `--landing-unfold`. The others stay open. A part's cards draw again when a check on its threads starts or lands: the map's `Stable` signature has each thread's check.
- **Run details** lists each fix check's call after the questions, with the words its thread starts with, its usage, problems and transcript. The analysis view carries every fix check of the analysis, against any last review, and the page puts the ones landed since over them. Like the questions, they're listed only where Run details is, on an analysis a model ran on.
