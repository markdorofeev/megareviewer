# Stage 87: Asking Claude about a point

**Status:** Done (branch claude/fervent-rosalind-a5b404, no PR: commits 80286b0e, b6d3fa0a, bdd4d097, d7a25990, 9d7189ac, 4251412f, b0455c04 and the one that sets this)
**Depends on:** 83, 84, 85, 86
**Owns:** the clarification in `src/domain/review/` and in ENGINEERING.md's language; the `Clarifier` port, the catalog's `clarifier` and a store for a run's input in `src/application/ports/`; `askAboutPoint` and the input a run keeps in `src/application/use-cases/`; the clarification events in `src/application/events/`; the `clarifications` table in `src/adapters/sqlite/`; the clarification variant, its prompt and each transport's call in `src/adapters/model/`; the routes in `src/adapters/http/` and `contracts/`; the conversation in `web/src/pages/review/PointCard.tsx` and Run details; this stage's text in DESIGN.md, ARCHITECTURE.md, `docs/design/findings.md`, `docs/architecture/model-passes.md`, `storage.md` and `ui-points.md`

## Read first

- `evals/spikes/finding-chat/RESULTS.md` and its script: what reads the cache on Claude Code and what doesn't.
- [Model passes](../architecture/model-passes.md): the four transports, where each puts the PR so later passes read it from the cache, and the lockdown.
- [Storage](../architecture/storage.md): `point_reviews` and the transcripts' folder.
- Stage 86's doc: the partial answer, `STREAMED_ANSWER_ENV` and the events module's latest value.
- `src/adapters/model/claude/claude-code-request.ts` (`passCall`), `request.ts` (`passRequest`), `src/adapters/model/opencode/opencode-request.ts`, `src/adapters/model/codex/`.
- `src/application/use-cases/run-pipeline.ts` (`runModel`, `modelStages`, `fitToModel`).

## Goal

A reviewer who doesn't follow a finding, or doubts it, asks Claude about it in the finding's card and reads the answer there, as it's written, with no copying into another tool. A follow-up continues the same conversation. On Claude Code, the API and opencode the question reads the PR from the prompt cache the run's passes wrote, so an answer costs cents and comes in seconds.

## What was measured

The spike, Claude Code 2.1.303 on a Claude plan, Sonnet 5.5, small-feature (8,394 tokens of prefix):

| Call | Cache read, written | Seconds | At API prices |
|---|---|---|---|
| Findings pass | 0, 8,394 | 13.1 | $0.049 |
| The pass's system prompt and schema, the question on stdin | 5,815, 916 | 4.4 | $0.007 |
| Follow-up, the first exchange in the message | 5,815, 1,173 | 3.7 | $0.008 |
| The pass's system prompt, no schema | 0, 5,136 | 5.0 | $0.026 |
| `--resume` of the pass's saved session | 8,394, 1,912 | 5.5 | ≈ $0.011 |

On a 134k-token PR such as delphi-code #2, by the same rates: about $0.03 to $0.04 a question with the cache warm, about $0.55 with it cold on Claude Code's 1-hour cache and $0.34 on the API's 5-minute one, Sonnet at API prices; Haiku a twentieth of that.

## Decisions

This stage writes them into DESIGN.md, ARCHITECTURE.md and the files under `docs/`, each with its alternatives.

### What the reviewer gets

- **A clarification is a question the reviewer asks about a point, and Claude's answer.** A point's clarifications, in order, are its conversation. "Thread" was the alternative name; a review thread is already the host's conversation on lines. The term goes into ENGINEERING.md's language first.
- **Any point:** a finding, or a mismatch no finding names. The message carries the one it is.
- **One conversation per point.** A follow-up carries the exchanges before it, since "and what's the smallest fix?" means nothing alone. A new conversation per question was the alternative: the reviewer would repeat themselves, and it saves about 300 tokens an exchange.
- **Conversations don't see each other.** A question about f3 carries f3 and its own exchanges, never f1's. A question across points is the PR-level "Ask the code" of ARCHITECTURE.md's later list, not this card.
- **One answer at a time per point;** other points can be asked at the same time.
- **The answer is text, shown as text,** as it's written. It never changes the point: raising or dismissing stays the reviewer's. It's never published.
- **No limit on a conversation's length that drops anything.** When one no longer fits the model, the call fails and says so, as a too-large PR does.
- **Conversations go with the run.** A new run of the AI review or Remove AI review removes them: a new run's `f1` is another finding.
- **No key in the keymap.** A field and a Send button in the card. No cost line in the card; Run details lists each clarification's call, its usage and its transcript.

### How it reads the cache

- **A question is a new call with the run's prefix, not a resumed session.** Each transport builds it with the same function its passes do, so the prefix can't drift: on Claude Code `passCall`'s system prompt file, schema, tools and reader directory; on the API `passRequest`'s system, PR message with its breakpoint and reader tool; on opencode the passes' agent, entries and reader permissions. Resuming the findings pass's session was measured: it read the findings task too and wrote the pass's answer, and the answers were the same, but it saves the PR's code in the reviewer's `~/.claude/projects`, why forking a saved session per pass was rejected, and it has to run in the pass's directory.
- **The union every pass sends gains `{ pass: "clarification", answer: string }`,** in the review's and the tour's. On Claude Code the schema is a tool before the system prompt, so a call without it writes the PR again (measured: nothing read). On Codex the passes share the union too. The API and opencode send no format, and their clarification answers in plain text. Every fingerprint moves and the transports' prompt versions with them, so the pipeline version moves too.
- **The message after the cached prefix:** the instructions, then `<point>` (title, explanation, type, severity, file, lines and suggestion, or the mismatch's kind, words and files), then `<conversation>` with each earlier question and answer, then `<question>`. The point's words and the earlier answers were written by a model reading the PR, so they're data, every "<" written `<` as in `<previous_answer>`. The reviewer's question is trusted and still in its tag. The earlier exchanges are paid for again each time, measured at 257 tokens for one: caching them needs real turns, which on Claude Code is a saved session.
- **Effort medium,** set as each transport sets a pass's, which doesn't miss the cache.
- **The run's input is kept.** `runModel` saves the `AnalysisInput` that `fitToModel` passed, with whether the run asked for the tour (which union it sent) and whether the reader was on, as `input.json` in the analysis's transcripts folder, under the same 30-day removal. It's kept as data, not as a rendered prompt, since each transport renders it its own way and rendering is deterministic. Rebuilding it at question time was the alternative: preferences, guideline switches and files change after the run, and the prefix with them.
- **An analysis without a kept input** (run before this stage, or older than 30 days) gets one rebuilt as `modelStages` builds it, from the cached file contents and today's guidance. The answer comes without the cache, and its call record says the input was rebuilt. Failing was the alternative, and would show the reviewer less.

### Each transport

| Transport | The call | Cache |
|---|---|---|
| Claude Code | `runStructuredCall` with `passCall`'s request, the clarification's message, `STREAMED_ANSWER_ENV`, `takes` that accepts the clarification variant, `onPartial` reading `answer.answer` so far | Measured: the PR read; Claude Code on a plan writes it for an hour, and every read renews it |
| Anthropic API | `passRequest`'s request with the clarification's message as the task; text, streamed | 5 minutes; the run's breakpoint stays 5-minute (1-hour would cost about $0.20 more per run on a 134k PR) |
| opencode | A new session on the passes' agent with the run's entries; text; the session deleted once read, as a pass's is | As the passes' later sessions read it |
| Codex | One `codex exec` with the run's instructions file and the union as `--output-schema`, `--ephemeral` | Rarely: a new thread is a new cache key. Resuming the findings pass's thread is left out: two points' conversations would be appended to one thread |

Each runs under its transport's lockdown and stream checks unchanged.

### Where it lives

- **Domain:** `Clarification` (ID, point ID, order, question, answer or none, state *answering*, *answered* or *failed*, error, times, the model call) and the rule of one answer at a time per point; `answerSoFar(text)`, which reads the `answer.answer` string out of a partial StructuredOutput input and never throws, tested as `closedFindings` is, by cutting a real answer at every byte.
- **Ports:** `Clarifier` from `ModelCatalog.clarifier(optionId)`, as `linker` and `advisor`, built in each provider beside its passes; `clarify(input, { tour, reads }, point, earlier, question, { onPartial, onTranscript })` gives the answer's text and usage, or a `ModelError`. A store for the run's input (`TranscriptStore` extended, or a port of its own) with its fake and contract suite. `ModelCallName` gains `clarification`.
- **Use case `askAboutPoint(analysisId, pointId, question)`:** checks the point is the analysis's, that it has a model option, that nothing answers on the point and that the option's provider can run now (`model-unavailable` with why, as a run); writes the clarification as *answering*; starts the call apart from the request, so a closed page doesn't stop it; hands the text so far to a `ClarificationEvents` module shaped as the analysis events are, keeping the latest for a stream that opens late; writes the answer or the error, the usage, the call and the transcript. At startup, a clarification still *answering* is *failed*, as a tour left mid-way.
- **Storage:** a `clarifications` table: analysis, point ID, order, question, answer, state, error, times, the call as JSON. Not on the analysis: its JSON is rewritten whole on every save, 1.7 MB on graal #15134.
- **HTTP:** `POST /api/analyses/:id/points/:pointId/clarifications { question }` answers the new clarification, *answering*, or 409 while one answers on that point; `GET /api/analyses/:id/clarifications/:clarificationId/events` sends the text so far, then `answered` or `failed`, with the token in the query as the analysis's events route takes it. The analysis view gains each point's clarifications. The analysis's own events stream isn't used: it follows a run and ends at `done`, and a question comes long after.
- **Web:** in `PointCard`, the exchanges and the field; the answer grows as it streams; Send is off while that point's answer comes; a page reloaded mid-answer follows it again. Run details lists the clarifications' calls after the run's.

## Order of work

One agent, one PR per step, each passing `pnpm check`:

1. The term, the domain type, `answerSoFar`, the ports, fakes and contract suites, the table and the contract types: no behavior yet. Stage 02's change log gets a line.
2. The run keeps its input; `askAboutPoint` and the clarification events on the fake clarifier; the routes.
3. Claude Code: the union's variant, the prompt, the call; prompt versions, fingerprints and the pipeline version. A live check on small-feature like the spike's, its numbers in this doc's notes.
4. The API and opencode. A live check on each where credentials allow (see the plan README).
5. Codex.
6. The card, Run details, the design-system page and the e2e spec against the fake server.
7. The evals once on Sonnet 5.5 through Claude Code, for the union's change: findings and intent against the latest report. A regression stops the stage at step 3's change.

## Definition of done

- [x] A question on a finding and on a mismatch is answered through each of the four transports, streamed on Claude Code and the API; through Claude Code a second question on another point reads the PR from the cache, which a live check records. Live on Claude Code and Codex; on the API and opencode by the adapters' tests, their live checks open (see the notes).
- [x] A follow-up carries the point's earlier exchanges and no other point's; a test holds the message's shape and the escaping.
- [x] The fingerprints prove each transport's clarification shares its passes' prefix byte for byte up to the message.
- [x] A run keeps its input; an analysis without one is answered from a rebuilt input.
- [x] One answer at a time per point; a reload mid-answer follows it; a server stopped mid-answer marks it failed at start; a new run and Remove AI review remove the conversations.
- [x] The card in light, dark and the color-blind palette in the design-system page, WCAG 2.2 AA; an e2e spec asks, watches the answer stream, reloads and sees it end.
- [x] The evals' report for the union's change is under `evals/reports/`: [clarification-variant.md](../../evals/reports/2026-12-03/clarification-variant.md), no regression.
- [x] `pnpm check` and the e2e suite pass.

## Out of scope

- A question across points or about the whole PR ("Ask the code").
- Caching the earlier exchanges, which needs saved sessions on Claude Code.
- The cache on Codex, which needs a thread per point forked from the findings pass's.
- Turning an answer into a comment, or a question into a review signal.
- Carrying conversations over to a new run or new commits.

## Notes for later stages

- **Live check on Claude Code** (`node evals/clarification-live-check.ts claude-code`, 2026-12-03, Claude Code 2.1.303 on a Pro plan, Sonnet 5.5, small-feature with a fresh line in its description): the intent pass wrote 6,946 tokens in 4.9 s; the findings pass then read 5,816 and wrote 2,579 in 13.6 s. A question about the first finding read 5,816 and wrote 1,045 in 4.2 s, $0.0084 at API prices; the follow-up with that exchange in its message read 5,816 and wrote 1,382 in 2.8 s, $0.0089; a question about the second point read 5,816 and wrote 1,034 in 5.6 s, $0.0083. Each answer streamed, in 47 to 79 pieces. The first question's stream is the adapter's fixture, `clarification.jsonl`.
- **Live check on Codex** (`node evals/clarification-live-check.ts codex`, 2026-12-03, signed in with ChatGPT, GPT-6 Luna): the question, the follow-up and a question about another point each took 7.3 to 8.2 s, read nothing from the cache, as expected of a new thread, and cost about $0.0009 each at OpenAI's prices: 8,800 to 8,930 input tokens and 97 to 126 output.
- **Open: the live checks on the API and opencode.** `node evals/clarification-live-check.ts api` and `… opencode --model anthropic/claude-haiku-5-5` are ready; on 2026-12-03 the API refused the environment's `ANTHROPIC_API_KEY`, and opencode's one provider was that key. The tests hold that each sends its passes' request byte for byte up to the task, so each reads the cache where its passes did.
- **opencode's harness directory is known by its files,** not by the run's input object: opencode puts the directory's path ahead of the PR, and a question reads the run's input again from `input.json`, a new object, so it would have run in a new directory and read nothing from the cache. One directory instance is shared by the passes and the questions; after a restart the path is new, as a new `mkdtemp`.
- **The card's field opens from a button.** Ask Claude, among the card's buttons, opens the field and Send; once a point has a conversation, it and the field stay. A field on every card was what this doc said; it's a box under each of up to ten cards that most points never need. Enter sends, as in the preferences' one-line field.
- **The view's clarifications drive the card.** The page follows each clarification still answering on its own stream and reads the view again when one ends or a question is asked, so the POST's answer isn't kept apart. The dev server's mock answers every question at once, and the fake server holds answers mid-way with `POST /__fake/hold-answers` and `/release-answers`.
- **Codex doesn't ask to read in a question,** and a question isn't run again without the reader when its reading fails, as a pass is: it fails and says why.
- **Evals** (2026-12-03, 30 cases, Sonnet 5.5 through Claude Code, p25): the baseline's scores, recall 25/27, noise 1/40, no pass answering the clarification variant and no retry; [the report](../../evals/reports/2026-12-03/clarification-variant.md). The baseline wasn't replaced.
- **Prompt versions:** the union's variant moved Claude Code's to 25 and Codex's to 22, and `PIPELINE_VERSION` to 27, as decided, though pipeline.md says the model isn't in it: without the bump an analysis whose run sent the old union keeps it, and a question about it reads nothing from the cache. The later steps' requests changed only within this branch, so they moved the fingerprints and not the versions again.
