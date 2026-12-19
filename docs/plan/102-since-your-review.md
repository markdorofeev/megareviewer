# Stage 102: Since your review

**Status:** Done (branch claude/stage-102-since-your-review, no PR: ed70245, 598e71e, 5e470ed, f4e04d9, cffb93b, 623c246, 5aba8aa, 4e1a774, 31898eb, 642f81c, 6c7d985, 99d762d)
**Depends on:** 40, 66, 92. Stage 40 is built; what it has open, applying a batch of suggestions, was removed since (see [ui-threads.md](../architecture/ui-threads.md)), so it doesn't hold this stage up.
**Owns:** the last review and the delta in `src/domain/review/` and `src/domain/diff/`, and their terms in ENGINEERING.md's language; the `PullRequestHistory` port, its fake and contract suite in `src/application/`; `deltaSinceLastReview` in `src/application/use-cases/`; `lastReview` and `diffAt` in `src/adapters/github/`, `src/adapters/bitbucket/` and over the copy in `src/adapters/git/`; the delta route in `src/adapters/http/` and `contracts/`; the view switch, Your comments, the changed hunk's diff against the last review and the gone hunks in `web/src/pages/review/`; this stage's text in `docs/design/re-review.md`, `docs/architecture/re-review.md` (new), `ui-review-page.md`, `git-hosts.md` and `ARCHITECTURE.md`'s table

## Read first

- [docs/design/re-review.md](../design/re-review.md): what the view is and why, and the alternatives rejected. This stage builds everything in it but the fix check, which is stage 103's.
- [ui-publishing.md](../architecture/ui-publishing.md), "New commits while drafts wait": `carryPlace`, which this stage's comparison is built on.
- `src/domain/diff/carry-lines.ts` and its tests.
- [ui-threads.md](../architecture/ui-threads.md): threads are read live, `ReviewThreads`, the thread's author and `originalCommit`.
- [git-hosts.md](../architecture/git-hosts.md) and [local-checkout.md](../architecture/local-checkout.md): what each host gives, and the copy megareviewer keeps (stage 66).
- `web/src/pages/review/LayoutSwitch.tsx`, `Segmented.tsx`, `ReviewBar.tsx`, `Rail.tsx` and the pager in `PointStepper.tsx` and `ThreadStepper.tsx`.

## Goal

A reviewer who submitted a review and comes back after a push presses Since your review in the bar and sees their own threads first, then only the code that changed since they reviewed, each changed hunk against the lines they saw, then the new code. All stays the page it is. Switching between the two is instant and keeps the place.

## Decisions

The product decisions are in [docs/design/re-review.md](../design/re-review.md). The ones this stage makes about how it's built, which it writes into `docs/architecture/re-review.md` with their alternatives:

### The delta is pure and comes with nothing new from the host

- **`deltaSince(lastReviewDiff, diff)` in `src/domain/diff/delta.ts`** answers each hunk of `diff` *seen*, *changed* or *new*, and each hunk of `lastReviewDiff` none of whose lines is in `diff` as *gone*. It's built on `carryPlace`: a hunk is *seen* when every one of its added and removed lines carries to a line of one hunk of the last review, on the same side, the same text, and that hunk's lines all carry back; *new* when none carries; *changed* otherwise. Context lines don't count: a hunk whose neighbours moved isn't changed. Tested as the mechanical proofs are, with adversarial cases: a line repeated elsewhere in the file, a hunk split in two or two joined, a rename with an edit, a whitespace-only edit, which is *changed*. A false *seen* hides code the reviewer didn't read, so every doubtful case is *changed*.
- **A changed hunk's diff against the last review** is the hunk's new side against the new side of the last review's hunks its lines carry to, as a diff of its own (`interdiff`), with the line numbers of the new side. Pure, in the same module.
- **The last review is picked in the domain:** `lastReviewOf(local, host)` takes the newest of the publications on this machine and the host's answer, by time. Both are `{ headSha, at, source }`.

### Where the last review and its diff come from

- **A port of its own, `PullRequestHistory`:** `lastReview(ref, user)` answers the current user's newest review on the PR with the head it was on, or none; `diffAt(ref, headSha)` answers the PR's diff as it was at that head. Not on `GitHost`, which publishes and reads the PR as it is; not on `ReviewHistory`, which reads the reviewer's comments across a repository's PRs for preferences.
- **GitHub:** the PR's reviews by the current user, newest `submitted_at`, its `commit_id`; a pending review isn't one. `diffAt` is the compare of the PR's base branch with that commit, three dots, parsed by the diff parser the pipeline uses.
- **Bitbucket:** the PR's `activity`. Its `update` entries are the pushes, each with the source commit and its date; the current user's approval, changes-requested and comment entries are the review's acts (their keys read from a recorded response, not from this doc). The last review's head is the newest update at or before the newest act. When the activity can't be read, the commits' committer dates stand for the pushes. `diffAt` is the repository's `diff` of that commit against the base branch, which Bitbucket takes at the merge base.
- **Over the copy** (stage 66), `diffAt` is `git diff base...head`, for a commit the host no longer serves after a force-push. The use case asks the copy only when the host's answer is not found.
- **The stored analysis first.** An analysis of the PR at the last review's head, at any pipeline version, has its diff, and no request is made.
- Each adapter passes the one contract suite, recorded from real responses where credentials allow (see the plan README).

### The use case and the route

- **`deltaSinceLastReview(analysisId)`** reads the publications on this machine and the host's last review, picks the newest, reads its diff, and answers `{ lastReview, hunks, gone }`, or none when there's no last review, its head is the analysis's, or nothing is changed, new or gone. It's computed once per analysis and last review and kept in memory; a review submitted since moves the last review, and the next read computes it again.
- **A failure is a warning, never a failed page.** When the host or the copy can't give the diff, the view answers none with the reason, and the page says nothing: All is whole. Run details doesn't list it; the server's log does.
- **`GET /api/analyses/:id/delta`** in `contracts/`: the last review's head, time and source, each hunk ID with its class, each changed hunk's interdiff, and the gone hunks with their file and lines. Not in the analysis view: the analysis is cached by head and pipeline version, and the last review moves without either.

### The page

- **The switch is a second `Segmented` after the layouts',** All and Since your review with the count of changed and new hunks, in the Code layout only. It comes in with the motion tokens' base duration once the delta is read, and moves nothing else on the row: its place is kept from the first render when the analysis has another analysis of the PR or the PR has a publication, and given back when the delta answers none.
- **The view is a filter of the hunks the page already has.** No request on switching. `?view=since` in the address, read and written as the layout's is.
- **The place is kept** by the current hunk's ID; when the other view hasn't it, the nearest hunk after it in reading order that it has, else the nearest before.
- **Your comments** (taken out since, see Changes after the stage) is a list above the code: the threads whose first comment is the current user's and is older than the last review, unresolved first, each its first words, its replies' count and its state; stage 103's fix check goes in its rows. A row goes to the thread on its lines. A thread on a file the view doesn't show still goes: its seen hunk is shown, marked seen.
- **A changed hunk** reads against the last review by default in this view, with a two-way control on the hunk's header for the base. The control is the diff view switch's look, `DiffViewSwitch`.
- **Gone hunks** close the view, each its file and the lines the last review had, read-only.
- **The tree, the pager and Next** walk the view's hunks only. The tree's counts are the view's.

## Order of work

One agent, one PR per step, each passing `pnpm check`:

1. The terms (already in ENGINEERING.md), `deltaSince`, `interdiff`, `lastReviewOf` and their tests, adversarial cases first. No behavior on the page.
2. The port, its fake, the contract suite, `deltaSinceLastReview` on the fake, the route and the contract types. Stage 02's change log gets a line.
3. GitHub's adapter, then Bitbucket's, then the copy's `diffAt`. A live check on a scratch PR on each host where credentials allow: review, push, read the delta.
4. The switch, the filter, the address and the place.
5. Your comments, the changed hunk's diff against the last review, the gone hunks.
6. The design-system page, and an e2e spec against the fake host: review, push, open Since your review, switch back and forth on a hunk in both views and on one in All only.

## Definition of done

- [x] `deltaSince` never answers *seen* for a hunk with a line the last review's diff hasn't, on its adversarial tests.
- [x] The last review is found on GitHub from a review submitted here and from one submitted on github.com, and on Bitbucket from an approval and from a comment alone; both by the contract suite, live where credentials allow. Bitbucket's activity is recorded from public PRs; GitHub's reviews are synthetic, and neither host was checked live on a scratch PR (see Open issues).
- [x] A rebase that changed nothing of the PR shows no switch.
- [x] Switching keeps the current hunk, or lands on the nearest one; reload and Back keep the view.
- [x] Your comments (taken out since), the changed hunk's two diffs and the gone hunks in light, dark and the color-blind palette, WCAG 2.2 AA: on the design-system page, by its accessibility checks in the four combinations.
- [x] `docs/architecture/re-review.md` written, with the alternatives this doc names; `ui-review-page.md`, `git-hosts.md` and ARCHITECTURE.md's table point to it.
- [x] `pnpm check` and `pnpm e2e` pass, but for two things of this container: `scripts/install.test.ts`'s unwritable prefix, which root can write, and the design-system focus walk in dark and cb-light, cut short when the suite runs in parallel here and passing on its own.

## Out of scope

- The fix check: stage 103.
- Point states carried to a new analysis, the findings pass on the delta only, and a tour of the delta ([re-review.md](../design/re-review.md#later)).

## Notes for later stages

- **Seen is stricter than this doc's rule.** Besides every changed line carrying both ways to one hunk, the two hunks must change the same lines between the same neighbouring lines (`shapeOf` in `delta.ts`). carryPlace takes a lone distinctive line for the same one wherever it is, so `+ audit(user);` moved from `a()` to `b()` read as seen. A base edit right next to a change makes the hunk changed; one further away, or lines moved down, leave it seen.
- **New is a hunk none of whose lines, context included, carries.** So a whitespace-only edit of a pure addition is changed, as the decisions ask, and reads against the hunk the reviewer saw. A gone hunk is one no hunk reads against and none of whose changed lines carries.
- **carryPlace follows a file back to its name before a rename** (`carry-lines.ts`), since the delta carries lines from the new diff to the old one. Drafts carry the same way: one on a file whose rename the author reverted goes back to the old name (`draft.test.ts`, and a line in ui-publishing.md).
- **deltaSince's time.** Built per line, carryPlace made the delta quadratic: 1,264 ms on one synthetic file of 3,000 changed lines in 100 hunks moved down by a push, 64 ms on the repository's largest diff (delphi-account-connections, 1,650 lines, 48 hunks). With each file's shown lines and an index of their texts built once and kept with the parsed file, 40 ms and 27 ms. On 9,000 changed lines in 300 hunks of one file, the base moved down 5 lines and one hunk edited, 11.8 s before and 194 ms after; `delta.test.ts` holds that case to under a second. The coordinator measured 1.9 s and 20.3 s on 3,000 and 9,000 identical lines before the fix. The cache is kept with each parsed file rather than passed into an internal `carryPlaceIn`, so drafts get it too.
- **`scripts/install.test.ts` fails in this container,** which runs as root, so a folder made read-only is still writable: the environment's, not this stage's.
- **`lastReview(ref)` takes no user:** each adapter asks who its credentials belong to, as `ReviewHistory` does.
- **`diffAt` takes a range,** `{ base, head }`, the base being the analysis's merge base: GitHub's compare and Bitbucket's `topic` diff both start at the merge base of the two, which is the PR's base at the last review as long as the base branch wasn't rewritten.
- **The copy can't give the diff.** Stage 66's copy holds one commit, fetched with `--depth=1`, so `git diff base...head` has no merge base in it. `CheckoutDiffs` runs it in whichever repository `lookUpCheckout` finds with the head, the reviewer's clones first; in practice it's their clones that answer.
- **Bitbucket's activity names commits by 12 characters.** The adapter looks the commit up for its full hash, in the PR's repository and then the fork's the activity names: a fork's commit isn't found by its short hash in the destination (atlassian/aws-s3-deploy#36).
- **Bitbucket's docs list `update`, `approval` and `comment` activity entries;** `changes_requested` comes from a live answer. Without the activity, the commits' `date` and the participant's `participated_on` stand in.

- **`?view=since` is a fourth value of the layout's `view`,** meaning the Code layout in Since your review; All writes `view=code`.
- **The view keeps the tree's path order,** and [re-review.md](../design/re-review.md) now says so: putting every changed hunk before every new one would make the tree and the cards disagree.
- **The hunk's header is a row of its own.** File cards draw no `@@` header, so a hunk the view shows that the reviewer saw has a row over it in the hunk header's colors: Seen, or Changed with the two-way control. Read against the last review, a changed hunk is drawn once, on its first part, read-only: its lines aren't the PR's diff.
- **A thread the diff no longer places keeps its file's first hunk in the view,** so its card shows it under Earlier comments.
- **The switch's kept place is `inert`** while the delta is read: the design-system page's focus walk found its buttons reachable inside `aria-hidden`.
- **Locally, the e2e and design-system specs need the installed Chromium** (`launchOptions.executablePath: /opt/pw-browsers/chromium`) where the pinned Playwright's isn't there; the config wasn't changed.

- **The switch's look is "segmented with a thumb",** which the user picked after the stage was accepted: a muted track, a card thumb that slides, a count pill in both states. `Segmented.tsx` isn't what the layouts' switch is built on, but the two sit side by side in the bar, so both are now on `ThumbTrack`; the verdict's `Segmented` keeps its look. The design-system screenshot baselines are macOS's, so they couldn't be updated here: CI's macOS job, or a Mac, has to run `playwright test --update-snapshots` for the design-system project.

## Open issues

- **No live check on a scratch PR.** There were no GitHub or Bitbucket credentials: GitHub's reviews are synthetic (`pull-request-history.synthetic.ts`, with `record-pull-request-history.ts` left to record them), and a review submitted here then on github.com, push, and the delta read, is still to try. Bitbucket's activity, commit lookups and diff are recorded from public PRs anonymously; who the credentials belong to is synthetic.

## Changes after the stage

- **Your comments was taken out** on the user's decision, during stage 103 (on branch claude/stage-103-fix-check): the list above the code repeated the threads the view already shows on their lines. The reviewer's threads stay in the view as this stage keeps them, a seen hunk shown for one and a file's first hunk for one the diff no longer places, and each card carries its fix check. The Decisions, the order of work and the Definition of done above name the list as it was built; [re-review.md](../design/re-review.md) has the decision.
