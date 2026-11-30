# What Claude Code does with an answer its schema refuses

Stage 83's spike, 27 Nov 2026, Claude Code 2.1.303 on a Claude plan, Haiku 5.5 at low effort, through megareviewer's own `claudeCodeArgs` with a two-field schema (`verdict`, an enum of `yes` and `no`, and `note`, both required). `node evals/spikes/schema-refusal/claude-code.ts <case>` writes each case's stream here, with the home folder, the temporary folders and any email address taken out. Four calls, about $0.001 at API prices in all.

| Case | What it asks | Turns | Output tokens |
|---|---|---|---|
| `enum` | `verdict: "maybe"`, then a valid answer | 2 | 292 |
| `missing` | no `note`, then a valid answer | 2 | 279 |
| `enum-partial` | `enum` with `--include-partial-messages` | 2 | 294 |
| `empty-search` | two Greps that find nothing, then an answer, with the reader | 3 | 230 |

## A refusal on the stream

1. An `assistant` event with the `StructuredOutput` tool use, its `input` the answer **in full**: `{"verdict":"maybe","note":"first"}`, `{"verdict":"yes"}`.
2. A `user` event with that use's `tool_result`, `is_error: true`, and the reason as its content: `Output does not match required schema: /verdict: must be equal to one of the allowed values: ["yes","no"]`, `Output does not match required schema: root: must have required property 'note'`.
3. The model's next turn: a sentence, then the answer again. On success the `tool_result` says `Structured output provided successfully` and the `result` event's `structured_output` is the second answer.

So the refused answer is there before the refusal, and the refusal is recognizable by its `is_error` on a `StructuredOutput` use. A turn is one assistant message ID: each message comes as an event per content block (thinking, text, tool use) sharing one `message.id`. `num_turns` in the `result` counts one more than the model's messages (3 for 2, 4 for 3), so it isn't the model's turns.

## Usage per turn

- **Without partial events, a turn's output tokens aren't on the stream.** Every `assistant` event of a message carries the `usage` of the message's start: its input, cache read and cache write are the turn's own and add up to the `result`'s (`enum`: 1,190 + 242 written, 0 + 1,190 read), but its `output_tokens` is 4 and 1 where the `result` says 292. Only the `result` has the session's output.
- **With `--include-partial-messages`,** each turn ends with a `stream_event` `message_delta` whose `usage` is the turn's final count, and the turns add up to the `result` exactly (`enum-partial`: 171 + 123 = 294 output, 363 + 241 = 604 written, 826 + 1,189 = 2,015 read, 2 + 2 input). The order is: the tool use, the `user` event refusing it, then that turn's `message_delta` and `message_stop`, then the next turn's `message_start`. So a session can be stopped after the refused turn's `message_delta` and before the next turn writes anything.

megareviewer's passes run without partial events today, and the flag is part of the request the Claude Code fingerprint holds. Stage 83 therefore stops a refused session only when its stream has the refused turn's final usage, which is never until stage 84 turns partial events on for the cache signal.

## A search that finds nothing

Grep's default mode, `files_with_matches`, answers `No files found` with `tool_use_result` `{"mode":"files_with_matches","filenames":[],"numFiles":0}`; `content` mode answers `No matches found` with `{"mode":"content","numFiles":0,"filenames":[],"content":"","numLines":0}`. megareviewer recorded both as a read of the path searched, `.` here, which no harness file is: a search with nothing found is a read of nothing that names nothing.

## What wasn't seen

No account detail is on these streams; the email address ARCHITECTURE.md says Claude Code puts in a session isn't on them. The init event's `memory_paths` names a temporary folder.
