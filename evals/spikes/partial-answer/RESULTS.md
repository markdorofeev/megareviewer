# Whether the findings pass's answer arrives in pieces on Claude Code

Stage 86's spike, 27 Nov 2026, Claude Code 2.1.303 on a Claude plan, Sonnet 5.5. `node evals/spikes/partial-answer/claude-code.ts` runs one findings pass on small-feature with megareviewer's own request, partial events on, and keeps every stream line with the milliseconds since the process started; `EAGER=1` sets `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1` in its environment. `stream.jsonl` is the run without it, `stream-eager.jsonl` the run with it.

| Run | Thinking | `StructuredOutput` starts | Answer's chunks | Findings closed | Result |
|---|---|---|---|---|---|
| As megareviewer runs it | 2.3 to 8.6 s | 8.57 s | 198, all from 11.839 to 11.863 s | 3, all at 11.84 to 11.86 s | 11.88 s |
| `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1` | 1.5 to 6.8 s | 6.78 s | 103, from 6.84 to 10.32 s | 3, at 8.07, 9.28 and 10.21 s | 10.34 s |

- **As megareviewer runs Claude Code, the answer comes whole at its end.** The tool block starts with one empty `input_json_delta`, then nothing for 3.3 s while the model writes the answer, then all 1,385 characters in 198 chunks within 24 ms, 20 ms before the result. Partial events show the answer split, not spread: there's nothing to show while it's written.
- **Claude Code buffers because its fine-grained tool streaming is off.** In 2.1.303, a tool gets `eager_input_streaming` on the first-party API only behind a feature flag (`tengu_fgts`, off for this account), or when `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING` is true. With it set, the answer streams as it's written: the first finding closed 2.3 s before the result, of a 3.5 s answer.
- **It changes the request:** the tool definition gains `eager_input_streaming: true`. The schema, the prompt and the message are the same. The API then sends the tool's input as it's generated without checking it's valid JSON on the way, which Claude Code still validates at the end.
