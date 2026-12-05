# Line history

How line history is read, kept, given to the passes and shown. [Design: line history](../design/line-history.md) says what it's for and why.

## When it runs

With the `line-history` feature flag on, history starts once the analysis is stored and the page has its diff, never inside prep: it's the last thing a review does, so nothing the page shows waits for it, a slow disk or Jira included. It's added to the analysis in place when it's in, as the unchanged callers are, and is in neither the analysis's ID nor the pipeline version.

The analysis says it's reading history (`readingHistory`), in the same write that says it's complete, so the page's events go on until history is in, as they do while callers are downloaded; a read an exit stopped is set back at startup and starts again when the review is opened. History is started after a new analysis completes, when a complete one is opened, and when its view is read, each with the flag on and none kept: reading the view is how a review already open gets it once the flag is turned on.

Request AI review never waits for it. A run reads the history the analysis has when it starts, and with none yet it reads the PR without the block, which is then the text it would be with the flag off, and Run details says history wasn't in yet. Waiting up to 10 s was the first version; even a short wait is a run held for something it can do without, and at 0.1 to 0.5 s for a medium PR, history is nearly always in before the reviewer clicks. A run started while the flag was off has none. Turning the flag on while a review is open starts history for that review, and turning it off leaves a run already started as it was.

## Reading git

History is read from a checkout that has the PR's base commit and isn't shallow (`git rev-parse --is-shallow-repository`): the reviewer's clone, found as [Local checkout](local-checkout.md) finds one. megareviewer's own copy has only the head commit, so it's never read for history. Every command goes through `runGit`, the runner that reads the reviewer's clones: no shell, every protocol refused, nothing written.

Per changed file, a blame and a log per hunk, up to 8 files at a time:

| Command | Gives |
|---|---|
| `git blame --first-parent -w --porcelain [--ignore-rev <sha> …] -L a,b -L c,d … <base> -- <old path>` | The commit on the base branch that last wrote each removed or rewritten line |
| `git log --first-parent -s --format=%H -n 20 -L a,b:<old path> -L c,d:<old path> … <base> --`, one per hunk | The last 20 changes to that hunk's ranges |

A log per file was the plan: with `-s` its commits can't be told apart by hunk, and a hunk's changes and fixes are its own. On delphi-code #2, 21 hunks in 13 files took 33 processes and 0.2 s.

The ranges are a hunk's old lines that are removed or rewritten, from the parsed diff; hunks that only add, and mechanical hunks, have none. `--first-parent` makes each line's commit the one the base branch took it in: the merge commit of a merged PR, the commit itself of a squashed or fast-forwarded one. One `-L` per range and a process per range was the first prototype: on a 685-range PR it started 1,370 processes and took 10.4 s, against one blame and one log per file. The revisions `.git-blame-ignore-revs` names are passed as `--ignore-rev`, read once with `git cat-file -p <base>:.git-blame-ignore-revs`: `--ignore-revs-file` reads the working tree's file, which may not be the base commit's. Before any of it, `git rev-parse --is-shallow-repository` and `git cat-file -e <base>^{commit}` say whether the clone can be read.

Then, for the past changes the store doesn't have, `git log --no-walk=unsorted --stdin --format=%H%x00%ct%x00%P%x00%s` with the commits on stdin, and what each was for:

- **A merge commit** (two parents): `git log --no-merges --reverse --format=%s <merge>^1..<merge>^2`, the merged branch's own subjects, oldest first, the first one kept.
- **Any other commit:** its own subject.

The PR number comes from the subject when the host writes one: GitHub's `Merge pull request #812`, a squash's trailing `(#812)`, Bitbucket's `(pull request #812)`. Otherwise there's none: no host request is made for it.

Ticket keys are `extractTicketKeys` over the merge's subject and the branch's subjects, at most 3 per past change, the rest counted.

Git stops at 30 s for a PR: the `Clock`'s wait aborts a signal that `runGit` kills its processes with, and no file starts after it. What it read by then is kept, and Run details says history was cut. A file git fails on is left out with a warn line; when every file fails, there's no history (`git-failed`).

## Tickets

`TicketSource` gets `getTicketSummaries(keys)`, which the Jira adapter answers with one `POST /rest/api/3/issue/bulkfetch` per 100 keys, `fields: ["summary", "issuetype"]`. A key Jira doesn't know, or the user can't see, comes back in `issueErrors` with its `errorMessage` and fails nothing else. That's why it isn't a JQL search: `key in (…)` fails whole when one key doesn't exist, which is why `getTickets` asks per key. Bulk fetch needs the `read:jira-work` scope and *Browse projects*, the same as `getTickets`. Its response is parsed with Zod in the adapter, and its contract test reads a recorded fixture.

`TicketSource` says its `site`, null without Jira, and `ticket_summaries` keeps each answer by site and key, with the time it was fetched; a row younger than 7 days is used instead of a request, since summaries change rarely and not never. A key Jira refused is kept too, for a day, so a PR full of `UTF-8`-like tokens the filter missed doesn't ask again on every open.

A ticket is a fix when its type's name is Bug, Defect, Incident or Hotfix, ignoring case. Jira has no flag for it and teams name types their own way, so Run details lists the type names it saw. A type the list misses is a change to this list, not a setting.

Without Jira, or for a key it refused, the summary is the past change's kept subject, and there's no type.

## What's kept

History is stored as facts and computed from them when read. Each fact has one owner and one row; nothing worked out from rows is stored.

| Fact | Owner | Changes | Table |
|---|---|---|---|
| A past change: its commit, when the base branch took it, its PR number, its subject, its ticket keys | The repository | Never | `past_changes`, `past_change_tickets` |
| A ticket's summary and type, or Jira's refusal | Jira | Rarely | `ticket_summaries`, asked again after 7 days, a refusal after 1 |
| Which past change last wrote which old lines of which hunk | The analysis | Never | `line_origins` |
| A hunk's recent past changes, newest first | The analysis | Never | `hunk_changes` |
| How the read went: the checkout, the base commit, timings, or why there was none | The analysis | Never | `line_history_reads` |
| What a run was given: refs, bytes, what was cut | The run | Never | The run's `input.json` |

Refs (`h1`), a past change's summary, a hunk's change count and fixes, and the counts of tickets by source are worked out each time they're needed. Refs are the prompt's encoding and never leave the model adapter. Ticket summaries can change after a run, but Run details shows what the run read, because the run's `input.json` keeps the block as it was given.

History is in tables of its own, not in the analysis's `payload` as the unchanged callers are. Past changes and tickets belong to the repository and to Jira and are shared by every analysis of it, which a JSON blob per analysis can't share: a second PR on the same code would describe the same commits and ask Jira for the same tickets again. Keeping it in `payload` was the alternative, simpler to load and to delete, and it copies each fact into every analysis that reads it.

### Domain

`src/domain/history/`, with `index.ts` as its entry point, holds the types and pure functions, Zod being its one import:

```ts
const OldLineRange = z.object({ first: z.number().int().positive(), last: z.number().int().positive() }).readonly();
const TicketKey = z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/).brand<"TicketKey">();

const PastChange = z.object({
  repository: RepositoryRef,
  commit: Sha, // with the repository, its identity: a merge, a squash or a fast-forwarded commit
  mergedAt: Instant,
  pullRequest: z.number().int().positive().nullable(),
  subject: z.string(), // the merged branch's first subject, or the commit's own
  ticketKeys: z.array(TicketKey).readonly(), // in the order the subjects name them
}).readonly();

const TicketSummary = z.discriminatedUnion("found", [
  z.object({ found: z.literal(true), key: TicketKey, summary: z.string(), type: z.string(), fetchedAt: Instant }),
  z.object({ found: z.literal(false), key: TicketKey, refusal: z.string(), fetchedAt: Instant }),
]);

const LineOrigin = z.object({ hunkId: HunkId, range: OldLineRange, commit: Sha }).readonly();
const HunkChange = z.object({ hunkId: HunkId, position: z.number().int().nonnegative(), commit: Sha }).readonly();

const LineHistoryGap = z.enum(["no-clone", "no-base-commit", "shallow-clone", "git-missing", "git-failed"]);

const LineHistoryRead = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none"), gap: LineHistoryGap, folder: z.string().nullable() }), // the clone that couldn't be read
  z.object({
    state: z.enum(["read", "cut"]), // cut: git's 30 s stopped it
    checkout: z.object({ folder: z.string(), baseCommit: Sha }),
    gitMs: z.number(), gitProcesses: z.number(), jiraMs: z.number(), jiraRequests: z.number(),
  }),
]);

/** The rows of one analysis's history, put together by the store. */
type LineHistory = {
  read: LineHistoryRead;
  origins: readonly LineOrigin[];
  changes: readonly HunkChange[];
  pastChanges: ReadonlyMap<Sha, PastChange>;
  tickets: ReadonlyMap<TicketKey, TicketSummary>;
};
```

What's worked out, as pure functions beside the types:

| Function | Gives |
|---|---|
| `isFix(ticket)` | A found ticket whose type is Bug, Defect, Incident or Hotfix, ignoring case |
| `summaryOf(change, tickets)` | The first found ticket's summary, else the subject, at most 255 characters |
| `fixesOf(hunkId, history)` | The hunk's changes with a fix among their tickets |
| `mergeRanges(origins)` | Adjacent lines of one commit as one range |
| `selectForBudget(history, hunks, bytes)` | What fits in the block, hunks without fixes cut first from the last file in path order (`hunks`), measured by `blockBytes` before the adapter's escapes |
| `pullRequestFromSubject(subject)` | `#812`, `(#812)` or `(pull request #812)`, else null |
| `citationsOn(finding, history)` | The finding's commits that its hunk has, in an origin or among its changes |
| `lineHistoryLines(block, write)` | The block's lines, written with the model adapter's escapes, or none for measuring |
| `lineHistoryView(history, given, cited, repo, site)` | What Run details and the cards show |

A finding's citations are `history: Sha[]` in the domain, empty when it cites none.

### Ports

```ts
/** git at the base commit, read-only. */
interface LineHistorySource {
  check(base: Sha): Promise<Result<void, GitError>>; // the base commit is there and the clone isn't shallow
  origins(base: Sha, path: string, ranges: OldLineRange[]): Promise<Result<{ range: OldLineRange; commit: Sha }[], GitError>>;
  changes(base: Sha, path: string, ranges: OldLineRange[], limit: number): Promise<Result<Sha[], GitError>>;
  describe(commits: Sha[]): Promise<Result<Omit<PastChange, "repository">[], GitError>>;
  processes(): number;
}

/** A clone opened for history; its git stops when `signal` aborts. */
interface LineHistorySources {
  at(dir: string, signal: AbortSignal): LineHistorySource;
}

interface TicketSource {
  // added beside getTickets
  readonly site: string | null;
  getTicketSummaries(keys: TicketKey[]): Promise<Result<TicketSummary[], TicketError>>;
}

interface LineHistoryStore {
  pastChanges(repository: RepositoryRef, commits: Sha[]): Promise<PastChange[]>; // the ones already known
  savePastChanges(changes: PastChange[]): Promise<void>;
  ticketSummaries(site: JiraSite, keys: TicketKey[]): Promise<TicketSummary[]>;
  saveTicketSummaries(site: JiraSite, tickets: TicketSummary[]): Promise<void>;
  load(analysisId: AnalysisId, site: string | null): Promise<LineHistory | null>; // the site's tickets
  save(analysisId: AnalysisId, read: LineHistoryRead, origins: LineOrigin[], changes: HunkChange[]): Promise<void>;
}

interface FeatureFlagStore {
  switched(): Promise<ReadonlyMap<FeatureFlagName, boolean>>; // only the flags the reviewer switched
  set(flag: FeatureFlagName, enabled: boolean): Promise<void>;
}
```

`readLineHistory(analysis)` is the use case; the runner calls it only with the flag on. It finds the clone among the folder megareviewer was pointed at, the folders read before and the home folder's clones, never a folder of megareviewer's own copies, takes each changed file's old ranges from the hunks, runs `origins` per file and `changes` per hunk, 8 files at a time, `describe`s only commits the store doesn't have, asks `getTicketSummaries` only for keys missing or stale by the `Clock`, saves the rows, and emits the event that adds history to the open review. It depends on the ports alone; `cli` wires the adapters.

### Tables

```sql
CREATE TABLE past_changes (
  host TEXT NOT NULL, owner TEXT NOT NULL, repo TEXT NOT NULL, sha TEXT NOT NULL,
  merged_at TEXT NOT NULL, pull_request INTEGER, subject TEXT NOT NULL,
  PRIMARY KEY (host, owner, repo, sha)
);
CREATE TABLE past_change_tickets (
  host TEXT NOT NULL, owner TEXT NOT NULL, repo TEXT NOT NULL, sha TEXT NOT NULL,
  position INTEGER NOT NULL, ticket_key TEXT NOT NULL,
  PRIMARY KEY (host, owner, repo, sha, position),
  FOREIGN KEY (host, owner, repo, sha) REFERENCES past_changes ON DELETE CASCADE
);
CREATE TABLE ticket_summaries (
  site TEXT NOT NULL, key TEXT NOT NULL,
  summary TEXT, type TEXT, refusal TEXT, fetched_at TEXT NOT NULL,
  PRIMARY KEY (site, key),
  CHECK ((summary IS NOT NULL AND type IS NOT NULL AND refusal IS NULL)
      OR (summary IS NULL AND type IS NULL AND refusal IS NOT NULL))
);
CREATE TABLE line_history_reads (
  analysis_id TEXT PRIMARY KEY REFERENCES analyses(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('none', 'read', 'cut')), gap TEXT,
  folder TEXT, base_sha TEXT,
  git_ms INTEGER, git_processes INTEGER, jira_ms INTEGER, jira_requests INTEGER,
  read_at TEXT NOT NULL
);
CREATE TABLE line_origins (
  analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  hunk_id TEXT NOT NULL, first_line INTEGER NOT NULL, last_line INTEGER NOT NULL, sha TEXT NOT NULL,
  PRIMARY KEY (analysis_id, hunk_id, first_line)
);
CREATE TABLE hunk_changes (
  analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  hunk_id TEXT NOT NULL, position INTEGER NOT NULL, sha TEXT NOT NULL,
  PRIMARY KEY (analysis_id, hunk_id, position)
);
CREATE TABLE feature_flags (
  name TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), updated_at TEXT NOT NULL
);
```

Times are ISO-8601 text, as every other table's are. `line_history_reads.folder` is kept for `none` too, when a clone was found and couldn't be read.

`line_origins.sha` and `hunk_changes.sha` have no foreign key to `past_changes`: the key needs the repository, which is the analysis's, so the store joins through `analyses`. Three columns on every row to enforce it was the alternative, the analysis's repository repeated. Deleting an analysis deletes its history; past changes and tickets stay for the next PR on the same code. Removing an AI run leaves history alone, since the model didn't make it.

Nothing else is stored for history: no index of the repository, no blame cache. A new push is a new analysis, and its git is the same 0.1 to 0.5 s again; a commit it describes again is already in `past_changes`.

## The block the passes read

`renderInput` writes `<line_history>` inside `<pull_request_data>`, after `<unchanged_callers>`, in the text every pass shares, so the prompt cache serves it to each pass after the first. Each title and summary goes through `escapeText`, and each attribute through `attributes`. With no history, nothing is written, and the text is byte for byte what it was, which a test holds.

```
<line_history>
<past_change ref="h1" commit="4f2a91c0b7de" merged="2025-03" pr="812">
<ticket key="PAY-41" type="Bug">summary: Customers charged twice on retry</ticket>
</past_change>
<past_change ref="h2" commit="9be03d17aa51" merged="2024-11">
summary: Retry failed charges on gateway timeout
</past_change>
<past_change ref="h3" commit="c81d4e6f0923" merged="2025-06" pr="901">
<ticket key="PAY-77" type="Bug">summary: Refunds issued twice</ticket>
</past_change>
<hunk_history hunk="h_3f9a0c1d2e4b5a67" changes="6" fixes="h1 h3">
40–48 h1
49–52 h2
</hunk_history>
</line_history>
```

A hunk is named by its ID, the one every other block and the answer use. A past change without found tickets has its kept subject as `summary:`. A range's numbers are the old line numbers the hunk prints on its `-` lines. Every summary is at most 255 characters, Jira's own limit for the field, with a cut subject ending in "…".

The block is at most 16 KB. Over that, hunks with no fixes lose their ranges first, from the last file in path order, then past changes no range cites go. If it's still over, the block isn't written and the run's warnings say so. A cut says what it left out at the block's end: `and 4 more ranges`, `and 2 more past changes`, as the callers block says `and N more`. When the PR fits only without it, it goes before the callers do, since callers show what breaks and history only why the code was there.

Only a run given the block has the system prompt's line, the `history` field in the answer's schema and the findings task's line on it, so a run without it sends byte for byte what it did, which the transports' fingerprint tests hold. opencode fixes an agent's system prompt in the server's config, so a run with history runs as a second agent, `megareviewer-history`. The system prompt says, beside its line on `<unchanged_callers>`:

> `<line_history>`, when it's there, says why the lines a hunk removes or rewrites were written: the past change that wrote each range, by its tickets, and which of the hunk's recent changes were fixes. A finding whose change undoes what a past change was for cites its ref. History alone is never a finding: a hunk that changed often, or a rewrite of a fix's lines that keeps what they do, is nothing to report.

## The answer

A finding has `history: string[]`, refs, empty when it cites none, in the union every transport parses. The model adapter turns each ref into its commit with the map it kept when it wrote the block, so the domain's finding holds `history: Sha[]` and refs go no further. `citationsOn` then keeps a commit only when the finding's hunk has it, in an origin or among its changes. A ref the block didn't have, or a commit the hunk doesn't, is a problem on the call, which a retry another problem asks for is told and Run details lists, as other mended problems are: "Finding 1, “Undoes the double-charge fix”, cites h3, which isn't in the line history of src/billing/charge.ts, lines 40–52", or "…cites h7, which the line history didn't have". A dropped citation never asks for a retry of its own: it would cost a whole findings pass. A finding whose citations all drop stays a finding, without them. `Finding.history` is absent when it cites none, so an analysis without citations is stored as it was.

The card shows a cited change as a guidance mark is shown, a line of its own under the finding's text: "From PAY-41: Customers charged twice on retry · 4f2a91c", the key linking to `<jira site>/browse/PAY-41` and the commit to the host's page for it. A change without a ticket shows its commit in the key's place: "From 9be03d1: Retry failed charges on gateway timeout". The analysis view carries what the cards and Run details need, `lineHistory`, null with the flag off.

## Feature flags

`src/domain/review/feature-flags.ts` lists the flags: a name, a title, one line on what it does, and its default, off. `line-history` is the first.

The `feature_flags` table keeps the switched ones: name, enabled, updated time. A flag that isn't in the table has its default. A row whose flag is gone from the code is ignored.

| Route | Does |
|---|---|
| `GET /api/feature-flags` | Every flag with its title, line and state |
| `PUT /api/feature-flags/:name` | `{ enabled }`, 404 for a name the code doesn't have |

The server reads a flag where its feature starts: line history once a review's diff is on the page, and when a run starts.

The Preferences page lists **Feature flags** under the repositories, `?scope=feature-flags`, and its panel is a row per flag: the title, the line and a switch, which saves as it's switched.

## Run details and the log

Run details has a **Line history** section after the guidance: the read and its counts from the analysis's history rows, and what the run was given, with its refs, from the run's `input.json`. Nothing at all with the flag off.

```
Line history from ~/code/shop at 4f2a91c
14 hunks · 9 past changes · 7 tickets, 6 from Jira and 1 from commit subjects · 3 fixes
git 0.4 s in 22 processes · Jira 0.8 s in 1 request
Given to every pass: 3.1 KB
  h1  4f2a91c  PR 812  PAY-41 Bug  Customers charged twice on retry
  h2  9be03d1          Retry failed charges on gateway timeout
  …
Ticket types seen: Bug, Story, Task
Jira couldn't fetch PAY-9: Issue does not exist or you do not have permission to see it.
```

What replaces the "Given" line when it wasn't given in full:

- "Not given: history wasn't in when the run started"
- "Not given: the PR fit only without it"
- "Cut to 16 KB: 4 ranges and 2 past changes left out"
- "History was cut at 30 s"
- "No history: the clone at ~/code/shop is shallow", or the other `LineHistoryGap` reasons with what would fix each

Dropped citations are among the calls' problems, where Run details already lists them.

The usage line counts it among what the run read: "Sonnet 5.5 through Claude Code with REVIEW.md and line history".

The server logs through the `Logger` port, a message and its fields, as the other use cases do, and never a summary, a subject or a path inside the repository:

| Level | Message | Fields |
|---|---|---|
| info | Read the line history of an analysis | `analysisId`, `state`, `hunks`, `pastChanges`, `pastChangesKnown` (already in the store), `tickets`, `ticketsFromJira`, `ticketsStale`, `fixes`, `gitMs`, `gitProcesses`, `jiraMs`, `jiraRequests` |
| info | Found no line history for an analysis | `analysisId`, `gap` |
| warn | History was cut | `analysisId`, `after` (`git-timeout`), `filesRead`, `filesLeft` |
| warn | Jira couldn't fetch a ticket for line history | `analysisId`, `key`, `message` (Jira's words) |
| warn | Couldn't read line history | `analysisId`, `step` (`git`, `jira`, `store`), the error's kind and message |
| info | Gave a run its line history | `analysisId`, `run`, `bytes`, `pastChanges`, `rangesCut`, `pastChangesCut`, or `notGiven` with why |
| info | Dropped a finding's citation | `analysisId`, `run`, `finding`, `ref`, `why` |
| debug | Skipped line history: the flag is off | `analysisId` |

`run` is the run's model option, `claude-code/claude-sonnet-5-5`. git's own words in a warn line have the file's path taken out. The clone's folder is shown whole in Run details: the page doesn't know the home folder to write it as `~`.

A failure is never thrown past the use case: history is best-effort. git failing is a `line_history_reads` row with its gap and a warn line; Jira failing leaves each summary to its subject and the types unknown, and is a warn line; either way the review is whole without it.

## Measured

On two private repositories of 4,400 commits each, replaying their last merged PRs, with blame and log per file, 8 at a time, up to 20 changes:

| PRs | git per PR | Tickets |
|---|---|---|
| 16 of 10 to 15 files and 600 to 1,000 changed lines | 0.10 to 0.53 s | 2 to 108 |
| 40 of any size, all history, a process per range | 0.34 to 0.50 s median, 10.4 s for one of 685 ranges | 0 to 184 |

Jira wasn't timed. One bulk fetch covers 100 keys: one request for 15 of the 16 medium PRs, two for the one with 108.

## Open questions

- Repositories that rebase-merge, where the base branch's commits name no PR or ticket, leave only subjects.
- The host's PR title, where the subject has none, would need a request per change. It's left out until a case shows a subject isn't enough.
- graal-sized history: blame of an old file walks further. The 30 s cap and the cut state are there for it, untimed.
