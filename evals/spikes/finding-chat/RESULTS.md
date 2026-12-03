# Whether a question about a finding can read the findings pass's cache

Spike, 3 Dec 2026, Claude Code 2.1.303 on a Claude plan, Sonnet 5.5. `node evals/spikes/finding-chat/claude-code.ts` runs the findings pass on small-feature with megareviewer's own request, its union given a third variant, `{ pass: "clarification", answer: string }`, and its session saved. Then it asks about the first finding four ways, each a process of its own. A fresh line at the start of the system prompt makes the run's prefix new. `RESULTS.json` has the answers.

| Call | Tools | First request: cache read, written | Seconds | Cost at API prices |
|---|---|---|---|---|
| Findings pass | StructuredOutput | 0, 8,394 | 13.1 | $0.049 |
| Same prefix: the pass's system prompt and schema, the question on stdin | StructuredOutput | 5,815, 916 | 4.4 | $0.007 |
| Follow-up: the same, the first exchange in the message | StructuredOutput | 5,815, 1,173 | 3.7 | $0.008 |
| Plain text: the pass's system prompt, no schema | none | 0, 5,136 | 5.0 | $0.026 |
| `--resume` of the findings pass's saved session | StructuredOutput | 8,394, 1,912 | 5.5 | ≈ $0.011 |

- **A new process with the pass's prefix reads the whole PR from the cache.** The tool, the system prompt and the PR are what the passes already share; only the question's message is written. No saved session is needed for it, and a follow-up is the same call with the exchange so far in its message.
- **Without the schema nothing is read.** The StructuredOutput tool comes before the system prompt, so a call without it is another prefix and writes the PR again. A chat on Claude Code has to answer through the same union every pass of the run sent, so the clarification variant goes into the union, and the tour's variant when the run had it.
- **Resuming the pass's own session works and buys little.** It read the PR and the findings task, 8,394 tokens, and wrote the pass's answer and the question. The model then has its own answer in front of it; with the finding in the message, the four answers said the same thing. It saves the session in `~/.claude/projects`, where the reviewer sees it in Claude Code, which is why forking a saved session per pass was rejected (model-passes.md), and it has to run in the pass's directory. Claude Code's `total_cost_usd` for a resumed session counts the pass too ($0.060); the call alone is about $0.011.
- **The cache lives an hour.** Claude Code on a plan writes it with a 1-hour TTL (`ephemeral_1h_input_tokens`, `evals/spikes/cache-signal/`), and every read renews it, so a reviewer who asks within the hour of the run, or of their last question, reads the PR from cache. Later, the first question writes the PR again.
