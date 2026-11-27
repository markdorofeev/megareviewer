// Whether the findings pass's answer arrives in pieces over its writing, on Claude Code:
// node evals/spikes/partial-answer/claude-code.ts
// Spends the reviewer's plan: one findings pass on small-feature through Claude Code on Sonnet 5.5,
// with megareviewer's own request, which has partial events on. Every stream line is kept with the
// milliseconds since the process started, in stream.jsonl beside this file, and a summary of when
// the thinking, the answer's chunks and the end came is printed.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCodeRequest } from "../../../src/adapters/model/claude/claude-code-request.ts";
import { claudeEnv } from "../../../src/adapters/model/claude/run-claude.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { smallFeatureInput } from "../../../src/application/testing/index.ts";

const OUT = new URL("./", import.meta.url).pathname;
const request = claudeCodeRequest(
  "findings",
  renderInput(smallFeatureInput),
  passMessage("findings", undefined),
  "claude-sonnet-5-5",
);
const dir = mkdtempSync(join(tmpdir(), "partial-answer-"));
for (const [name, content] of Object.entries(request.files))
  writeFileSync(join(dir, name), content);
const began = Date.now();
const child = spawn("claude", request.args, {
  cwd: dir,
  env: {
    ...claudeEnv(process.env),
    ...(process.env.EAGER === "1" ? { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: "1" } : {}),
  },
  stdio: ["pipe", "pipe", "pipe"],
});
const lines: string[] = [];
let buffer = "";
child.stdout.on("data", (chunk: Buffer) => {
  buffer += chunk.toString("utf8");
  const parts = buffer.split("\n");
  buffer = parts.pop() ?? "";
  for (const line of parts.filter(Boolean)) {
    lines.push(JSON.stringify({ ms: Date.now() - began, line: JSON.parse(line) }));
  }
});
child.stdin.end(request.stdin);
await new Promise<void>((resolve) => child.on("close", () => resolve()));
rmSync(dir, { recursive: true, force: true });
writeFileSync(join(OUT, "stream.jsonl"), `${lines.join("\n")}\n`);

const deltas: { ms: number; kind: string; size: number }[] = [];
for (const raw of lines) {
  const { ms, line } = JSON.parse(raw) as { ms: number; line: Record<string, unknown> };
  if (line.type === "stream_event") {
    const event = line.event as { type: string; delta?: Record<string, string> };
    if (event.type === "content_block_delta" && event.delta !== undefined) {
      const text = event.delta.partial_json ?? event.delta.thinking ?? event.delta.text ?? "";
      deltas.push({ ms, kind: event.delta.type ?? "?", size: text.length });
    }
  }
  if (line.type === "result") console.log("result at", ms, "ms");
}
const answer = deltas.filter((delta) => delta.kind === "input_json_delta" && delta.size > 0);
const thinking = deltas.filter((delta) => delta.kind === "thinking_delta");
console.log({
  thinking: { first: thinking[0]?.ms, last: thinking.at(-1)?.ms, count: thinking.length },
  answer: {
    first: answer[0]?.ms,
    last: answer.at(-1)?.ms,
    count: answer.length,
    chars: answer.reduce((sum, one) => sum + one.size, 0),
  },
});
