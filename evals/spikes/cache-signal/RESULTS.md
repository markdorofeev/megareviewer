# When a second pass can read the PR from the cache on Claude Code

Stage 84's spike, 27 Nov 2026, Claude Code 2.1.303 on a Claude plan, Sonnet 5.5. `node evals/spikes/cache-signal/claude-code.ts 3` runs the intent pass on small-feature with megareviewer's own request and `--include-partial-messages`, and starts the findings pass's process at the intent's first `message_start` stream event; the findings process is stopped at its own `message_start`, whose usage says what its prompt read from the cache and wrote to it. A fresh line at the start of the system prompt makes each run's PR a prefix no earlier run cached. `RESULTS-message_start.json` has the three runs.

| Run | `message_start` | First complete assistant message | Intent ends | Intent: cache read, written | Findings: cache read, written |
|---|---|---|---|---|---|
| 1 | 1.23 s | 4.61 s | 4.63 s | 1,506, 5,391 | 5,771, 2,690 |
| 2 | 1.20 s | 4.85 s | 4.87 s | 1,506, 5,392 | 5,770, 2,690 |
| 3 | 1.22 s | 4.51 s | 4.53 s | 1,506, 5,392 | 5,771, 2,689 |

- **A process started at `message_start` reads the PR from the cache.** The findings pass read 5,771 tokens, the whole prefix the two share: Claude Code's own and the schema's 1,506, which every run reads since the nonce comes after them, and the system prompt with the PR. What it wrote, about 2,690 tokens, is its own message, the findings task and the intent's results. No later event is needed. A first run before these three, the schema not cached yet either, read 5,771 and wrote 2,688 the same way.
- **The first complete assistant message comes as the intent ends,** 15 to 20 ms before its result, 3.3 to 3.6 s after `message_start`: the intent thinks and then answers in one message. Today's signal is so the intent's end, and the steps pass gains nothing from it on Claude Code, as the slice's table shows.
- **`message_start` comes about 1.2 s in on 7,000 tokens.** It's the time to read the prompt, which grows with the PR; on a large PR the gain is the intent's thinking and answer, 5 to 17 s on the reviewer's runs.
- The first `content_block_delta` comes 2 to 4 ms after `message_start`, so there's nothing between the two to choose.

`--include-partial-messages` works on 2.1.303, as stage 83's spike also found.
