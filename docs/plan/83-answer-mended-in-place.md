# Stage 83: An answer that's wrong in one place costs that place

**Status:** Done on `claude/ai-review-performance-ideas-dc16b0` (`a0e4b21`, `0a581e0`, `0942629`, `6739d2e`, `45a3317`, and the commit that marks it done). `pnpm check`: 230 test files, 4,643 passed, 6 skipped, no dependency violations.
**Depends on:** 68, 79
**Owns:** how a pass's answer is parsed, in `src/adapters/model/shared/pass-model.ts` and `output-schema.ts`; the drafts' hunk references in `src/domain/review/` and `src/application/ports/analysis-model.ts`; their checks in `src/application/use-cases/model-passes.ts` and the domain's `validate*` functions; what a Claude Code session did, in `src/adapters/model/claude/claude-code-call.ts` and `claude-code-output.ts`; `ModelCall`'s new fields and their lines in `web/src/pages/review/ModelCalls.tsx`; `evals/spikes/schema-refusal/`; this stage's text in ARCHITECTURE.md

## Read first

- [The slice in the plan README](README.md#twenty-first-slice-a-faster-ai-review): the measurements every stage of it rests on.
- `src/application/use-cases/model-passes.ts`: `callChecked`, its one retry, and what each pass mends after it.
- `src/adapters/model/shared/output-schema.ts`: `KEPT`, the keywords the sent schema carries. Everything else Zod checks alone, and the model was never told.
- ARCHITECTURE.md, Model passes: "A title or explanation longer than the prompt asks is kept as written, with no retry", the precedent this stage widens.

## Goal

A pass is run a second time only when its answer can't be used. Today one field that fails a pattern discards the whole answer, and a session whose answer Claude Code refuses thinks it through again, and neither is visible in Run details.

## Evidence

From the reviewer's stored runs on Sonnet 5.5 through Claude Code:

- graal #15134, 26 Nov, steps: attempt 1 failed as `invalid-output`, "must match pattern `/^h_[0-9a-f]{16}…$/` at `answer.steps[3].excerpts[1].hunkId`". The other steps were thrown away and the pass ran again, 8.8 s and then 7.3 s. The same on the findings pass costs 30 s to 4 minutes. The value the model wrote isn't recorded.
- The same run's findings call took 256 s: 35,765 output tokens, and the prompt read from the cache twice (634,008 tokens, twice the 317,004 the steps pass read), where every other call reads it once. So the session took two model turns. Nothing says why: no read is recorded, though 196 harness files were readable. It was a search that found nothing, which records no read, or an answer Claude Code refused. The run before it on the same PR took 140 s and 19,051 tokens in one turn.

## Decisions

This stage writes them into ARCHITECTURE.md, each with its alternative.

- **Zod at the edge enforces what the sent schema says, and nothing more.** The shape, the types, the enums. A constraint the sent schema drops (`pattern`, lengths, anything outside `KEPT`) is the model breaking a rule it was never given, so it's checked per item after the parse and is a problem on that item, never an answer that doesn't parse. A draft's hunk reference is a string until the application resolves it against the analysis's hunks; the domain's `HunkId` stays what it is everywhere else. A test holds it: every keyword outside `KEPT` in the passes' JSON schema is on a field the per-item checks cover.
- **A hunk ID that nearly names a hunk is read as that hunk.** An ID that isn't one of the analysis's, malformed or not, is mended when exactly one hunk's ID is within 2 edits of it and, for a finding or an excerpt, that hunk shows the lines given. Hunk IDs are 16 hex digits of a hash, so a near miss is a slip of the model's and not another hunk. It's among the call's problems as mended, with both values, and causes no retry. Dropping the item at once was the alternative: a finding lost to a typo. Retrying, as now, is a second pass for a character.
- **What still doesn't resolve follows the rules there are:** the retry is told, and after it the item is dropped. Which problems deserve a retry at all is not this stage's question.
- **A call's record says what its session did.** On Claude Code: how many model turns it took, each answer Claude Code refused with its reason (cut at 300 characters), and each search that showed no lines. Run details lists them under the call. Without this the 256 s call above can't be explained, and the next one couldn't be either.
- **megareviewer's checks decide, not Claude Code's validator.** When Claude Code refuses an answer the stream already showed, megareviewer parses that answer itself. If it passes, the session is stopped and the answer used: Zod already takes a missing nullable field and ignores an unknown one, which a strict JSON schema refuses. If it doesn't pass, the session goes on as now. The sent schema doesn't change, so neither do the cached prefix, the fingerprints or the prompt versions. Loosening the sent schema was the alternative: it changes what every pass sends, so it has to be measured on the evals, for a cause that isn't known yet. A session stopped this way has no `result` event, so its usage is the sum of its turns' own, and its cost is computed from the price table as the API transport's is.

## Order of work

1. **Spike, before any design is fixed:** `evals/spikes/schema-refusal/`. A tiny `claude -p` with `--json-schema` and a message that asks for a value the schema refuses (an enum value it doesn't have, a required field left out). Record the stream. It answers: what a refusal looks like on the stream, whether the refused answer is on it in full before the refusal, and whether usage is on each turn's event. Write `RESULTS.md`. If the refused answer isn't on the stream, the last decision above is dropped and recorded as such; the rest stands.
2. Per-item parsing and the near-miss mend, in the domain and the application, test first: the stored failure above as a case.
3. The session's record on Claude Code, then Run details.
4. Stopping a refused session whose answer passes, behind the spike's findings.

## Definition of done

- [x] An answer with one malformed hunk ID among good items yields the good items, a problem naming the bad value, and no second call unless the existing rules ask for one.
- [x] A near-miss ID is mended only with exactly one candidate and, for findings and excerpts, lines that hunk shows; tests cover two candidates, none, and lines that don't fit.
- [x] The test over `KEPT` fails when a new pattern is added to a draft without a per-item check.
- [x] Run details shows turns, refusals and empty searches for a Claude Code call; an analysis stored before parses without them.
- [x] The lockdown is what it was: the init check, the tool list, the read-outside kill. A test replays the spike's stream through it.
- [x] No prompt, schema or fingerprint changed; `pnpm check` passes.

## Out of scope

- Whether a problem the server mends anyway should be retried (the steps pass's unlinked stations, overlaps).
- The API, Codex and opencode sessions' records. Their answers go through the same per-item parsing.

## Notes for later stages

### What the spike found

`evals/spikes/schema-refusal/RESULTS.md` has it with the streams. On Claude Code 2.1.303:

- **A refusal** is the `StructuredOutput` tool use with the answer in full in its `input`, then a `user` event whose `tool_result` has `is_error: true` and the reason as its content ("Output does not match required schema: /verdict: must be equal to one of the allowed values"), then the model's next turn. So the refused answer is on the stream before the refusal, and the last decision stands.
- **A turn's own usage is on the stream only with `--include-partial-messages`.** Without it an assistant event's `usage` has the turn's input and cache counts, right, but the output tokens it started with: 4 and 1 where the session wrote 292. With it, each turn ends with a `message_delta` whose usage is final, and the turns add up to the `result` exactly; the refused turn's comes right after its refusal, before the next turn starts. The flag is in the arguments the Claude Code fingerprints hash, so this stage doesn't add it: a session is stopped only when every turn has its final usage, which today is never. **Stage 84's `--include-partial-messages` turns the stop on**, with no other change; `watchRefusals` already skips the text deltas. The fingerprint tests will move with the flag unless 84 leaves partial events out of what they hash.
- **`num_turns` isn't the model's turns:** 3 for 2 messages, 4 for 3. A turn is counted as the model's events up to the tool results that answer them, which holds without message IDs: `evals/record-claude-code.ts` strips them from the recorded fixtures.
- **A search that finds nothing** answers "No files found" (`numFiles: 0`) or "No matches found" (`content: ""`). `parseReads` records one with no path as a read of `.`, and one on a single harness file in `files_with_matches` mode as nothing; the Evidence above takes an empty search to record no read, which holds only for the second. The 256 s call is still unexplained: the record that says which it was starts with this stage.

### Where the code differs from this doc

- **The sent schema is byte for byte what it was,** which the fingerprints hold. The mismatch field lost its pattern, and Zod writes a plain nullable string as `type: ["string","null"]` where the patterned one was `anyOf`; an `examples` annotation keeps it `anyOf`. A field that loses a constraint later may need the same.
- **More than hunk IDs moved to the checks.** The keywords outside `KEPT` were a hunk ID's pattern (intent, findings, excerpts), `minLength` on a finding's title and a step's sentence, positive line numbers, one or two excerpts, and the patterns of a finding's mismatch and guidance ref; `PointLines`' refinement, a start not after the end, too, which no keyword shows. Each is a problem on its item: `blank` and `excerpts` are new `StepProblem` kinds, a reversed or non-positive range is `lines-outside`, a malformed mismatch is `unknown-mismatch` and a malformed ref a mark `checkGuidanceMark` drops. The test over `KEPT` fails on any constraint in the parse schema, a pattern or a length, rather than on one without a check: a check is item by item and can't be read off the schema.
- **A near miss toward a mechanical hunk** is mended if that hunk shows the lines, and then fails as `mechanical`, which the retry is told, as before.
- **Turns in Run details** show only above one, since every call takes one; the record always has the count.
- **The session record** is `ModelCall.session`: `turns`, `refusals`, `emptySearches` and `stopped`, absent on other transports and on calls stored before.

### For stage 84

- Every `runStructuredCall` that passes `takes` can now stop early on a stream with partial events; the guardrail and suggestion calls pass none. The cache signal can read `message_start` beside the watch in the same `onLine`; `watchRefusals.see` returns early for the deltas, so the extra lines cost a regex each.
- `parseSession` and `watchRefusals` both count turns at tool-result boundaries; partial `stream_event` lines aren't assistant events and don't start a turn.
