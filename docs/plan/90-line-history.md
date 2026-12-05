# Stage 90: Line history, behind a feature flag

**Status:** Done (branch claude/knowledge-graph-f34617, no PR: commits dae96c0b, ed78cd06, 48da3ee8, 6351b409, 4695fef8, 105732c6 and the one that sets this)
**Depends on:** 30, 65, 66, 68, 75, 83, 87
**Owns:** `src/domain/history/`; the feature flags in `src/domain/review/feature-flags.ts`; a finding's `history` in `src/domain/review/point.ts`; the `FeatureFlagStore`, `LineHistorySource` and `LineHistoryStore` ports and `getTicketSummaries` on `TicketSource`, with their fakes; `readLineHistory` and the history in a run's input in `src/application/use-cases/`; `LineHistorySource` in `src/adapters/git/`; the bulk fetch in `src/adapters/jira/`; the history and flag tables in `src/adapters/sqlite/`; `<line_history>`, its system prompt line and the `history` refs in `src/adapters/model/shared/`; the feature flag routes in `contracts/` and `src/adapters/http/`; the Feature flags panel in `web/src/pages/preferences/`; the cited line on a finding's card, Run details' Line history section and the usage line in `web/src/pages/review/`; this stage's notes in `docs/architecture/line-history.md`

## Read first

- [Design: line history](../design/line-history.md) and [Architecture: line history](../architecture/line-history.md): what's built, and the alternatives rejected.
- [Storage](../architecture/storage.md) for the new tables, [Main pages](../architecture/ui-main-pages.md) for the Feature flags panel, and the three new terms in ENGINEERING.md: past change, line history, feature flag.
- Stage 30's and 65's docs: how a checkout is found and read through `runGit`.
- `src/application/use-cases/analyses.ts` (`addCallers`, `writeWhenFree`, `announce`): how something read after the analysis is added to it in place.
- `src/application/use-cases/model-passes.ts` (`callChecked`) and `call-problems.ts`: how a call's problems are told to a retry and listed in Run details.

## Goal

A finding can say that a PR undoes what a past change was for, by the change's ticket: "This removes the idempotency check PAY-41 added after customers were charged twice." The model is given, for each hunk, why the lines it removes or rewrites were written. Nothing else on the page changes, and with the flag off nothing at all does.

## Decisions

The architecture doc holds them. What this stage adds is in its notes below.

## Order of work

1. **Feature flags:** the domain list, the `FeatureFlagStore` port and its table, the two routes, and the panel on the Preferences page.
2. **`src/domain/history/`:** the types and the pure functions, with their tests.
3. **Ports and adapters:** `LineHistorySource` on git, `getTicketSummaries` on Jira's bulk fetch, `LineHistoryStore` on SQLite.
4. **`readLineHistory`,** started once an analysis is stored and complete, never inside prep, and the event that adds history to the open review.
5. **The model's side:** `<line_history>` in `renderInput`, the system prompt's line, `history` refs on a finding, the citations checked, and the cited line on the card.
6. **Logging and Run details:** every log line of the architecture doc's table, Run details' Line history section, the not-given and cut lines, "and line history" in the usage line.

## Definition of done

- [x] `pnpm check` passes, and `pnpm e2e` after `pnpm build`: the Preferences page's four design-system snapshots were taken again for the Feature flags row.
- [x] The flag is off by default, and a test shows that off, no git or Jira work runs, the run's text, system prompt and schema are what they were, and the page shows nothing of history.
- [x] `renderInput`'s text is byte for byte the same with no history.
- [x] A live check with the flag on, on a PR whose repository has a full local clone: history in Run details and in the server log.

## Out of scope

- The evals cases the design doc describes (a fix undone, a fix rewritten), and turning the flag on by default.
- A host request for a PR's title where a subject names none.

## Notes for later stages

The live check, on delphi-code #2 with its full clone, a fresh database and no Jira: opened with the flag off, the log had only "Skipped line history: the flag is off" and the view no history. Switched on, reading the view started it: 21 hunks, 25 past changes, no ticket keys in the repository's subjects, git 0.2 s in 33 processes. A run on Sonnet 5.5 through Claude Code was given 3,271 bytes, 10 past changes, nothing cut, and logged so; its one finding cited none. Run details listed h1 to h10 with their commits and subjects, and the usage line read "with CLAUDE.md and line history". No Jira site means the ticket lines, a fix and a citation weren't seen live; the tests cover them.

What differs from the architecture doc as it was first written; the doc now says what was built.

- **A log per hunk, not per file.** `git log -L` over all of a file's ranges, with `-s`, can't tell which hunk each commit touched, and a hunk's changes and fixes are its own. So a file is one blame and one log per hunk. On delphi-code #2, 21 hunks in 13 files: 33 processes, 0.2 s.
- **`--ignore-rev`, not `--ignore-revs-file`.** The file option reads the working tree's copy, which may not be the base commit's, so the revisions are read once from `<base>:.git-blame-ignore-revs` with `cat-file -p` and passed one by one.
- **The ports grew what using them needed.** `LineHistorySource` has `check(base)` (shallow, base commit, git missing) and `processes()`, and is opened per clone by `LineHistorySources.at(dir, signal)`; the signal is how git stops at 30 s, through a fourth argument to `runGit`, which kills the process. `TicketSource` has `site`, the key ticket summaries are kept by. `LineHistoryStore.load` takes the site. `selectForBudget` takes the hunks in path order. `citationsOn` takes a hunk ID as the model wrote it.
- **The analysis says it's reading history** (`readingHistory`, default false): with it, `following` keeps the page's events going until history is in, as a download does. History starts after a new analysis completes (in the write that says so), when a complete one is opened, and when its view is read; the last is how a review already open gets history once the flag is turned on. A read an exit stopped is set back at startup.
- **Only a run given history sends anything new.** The system prompt's line, the findings task's line on `history` and the `history` field in the answer's schema are there only when a block is given; the fingerprint tests of the Claude Code, API and Codex requests didn't move. opencode fixes an agent's system prompt in its server config, so a run with history runs as a second agent, `megareviewer-history`, and `OPENCODE_PROMPT_VERSION` went from 20 to 21.
- **A dropped citation never asks for a retry.** It's among the call's problems, told to a retry another problem asks for, since a retry is a whole findings pass. Its text names the ref when the block had the commit, else what the model wrote. `Finding.history` and `Point.history` are absent when there's none, so stored analyses without citations are unchanged.
- **The block names hunks by ID** (`h_…`), as every other block and the answer do, not `path#n`. Its cuts are said at its end. Its size is measured before the adapter's escapes, `blockBytes`, which a test holds equal to the written block when nothing needs escaping.
- **Times are ISO text** in the new tables, as in every other; `line_history_reads.folder` is kept for `none` too, so Run details can say which clone was shallow.
- **The log:** `run` is the model option, `claude-code/claude-sonnet-5-5`. git's words in "Couldn't read line history" have the file's path taken out. A file git fails on is left out; all of them failing is `none` with `git-failed`. Run details shows the clone's folder whole, since the page doesn't know the home folder.
- **The card line** is "From PAY-41: Customers charged twice on retry · 4f2a91c", the commit after the summary; without a ticket, the commit takes the key's place.
- **Two things are called Feature flags.** The review page's header has a menu of that name, the page's display switches (`PageFlags`, renamed in `33470c54` on this branch's base), beside this stage's panel on the Preferences page. ENGINEERING.md's term is this stage's; the menu wants another name.
- **Jira's bulk fetch is from its docs.** No Jira site was configured: `bulkfetch.synthetic.json` is written from the REST v3 docs, `issueErrors[].id` as the key asked for. Recording it against a real site is open; a moved issue answers under its new key, which is read as "Jira didn't answer for this key".
