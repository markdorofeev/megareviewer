# Stage 90: Line history, behind a feature flag

**Status:** In progress (branch claude/knowledge-graph-f34617)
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

- [ ] `pnpm check` passes.
- [ ] The flag is off by default, and a test shows that off, no git or Jira work runs, the run's text, system prompt and schema are what they were, and the page shows nothing of history.
- [ ] `renderInput`'s text is byte for byte the same with no history.
- [ ] A live check with the flag on, on a PR whose repository has a full local clone: history in Run details and in the server log.

## Out of scope

- The evals cases the design doc describes (a fix undone, a fix rewritten), and turning the flag on by default.
- A host request for a PR's title where a subject names none.

## Notes for later stages
