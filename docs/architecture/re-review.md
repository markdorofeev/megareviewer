# Re-review

How Since your review is built: the last review, the delta, where the diff the reviewer saw comes from, the route and the page. What it is and why is in [Re-review](../design/re-review.md). The fix check is stage 103's and isn't here yet.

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
- **Your comments** (`YourComments`) is a list above the code: the threads whose first comment is the reviewer's and no newer than the last review, unresolved first, each its first words, file, replies, Outdated and its state. A row goes to the thread as the pager does. The hunk a thread is on is shown, marked seen; a thread the diff no longer places keeps its file's first hunk, so its card shows it under Earlier comments. Stage 103's fix check goes in its rows.
- **A changed hunk** has a row over it, in the hunk header's colors, with Changed and a two-way control in the diff view switch's look: against your last review, the default, or against the base. Against the last review it's drawn once, on its first part, as its interdiff, read-only since its lines aren't the PR's diff; threads and points still show on its new-side lines. A seen hunk the view shows has a row that says Seen. New hunks read as in All.
- **Gone hunks** (`GoneHunks`) close the view: each its file and the lines the last review had, read-only.
