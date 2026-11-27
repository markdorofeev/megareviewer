// Whether a pass started at the intent's `message_start` reads the PR from the prompt cache:
// node evals/spikes/cache-signal/claude-code.ts [runs] [signal]
// Spends the reviewer's plan: per run, the intent pass on small-feature through Claude Code on
// Sonnet 5.5, and the findings pass's first request, stopped once its usage is known. `signal` is
// the event the second process starts at: message_start (the default), first-delta (the first
// content_block_delta), or assistant (the first complete assistant message, today's signal).
// A fresh line at the start of the system prompt makes every run's prefix new, so no run reads an
// earlier one's cache. Writes RESULTS.json beside this file.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCodeRequest } from "../../../src/adapters/model/claude/claude-code-request.ts";
import { claudeEnv } from "../../../src/adapters/model/claude/run-claude.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { smallFeatureInput, smallFeatureIntent } from "../../../src/application/testing/index.ts";
import type { ModelPass } from "../../../src/domain/review/index.ts";

const MODEL = "claude-sonnet-5-5";
const OUT = new URL("./", import.meta.url).pathname;
const runs = Number(process.argv[2] ?? 3);
const signal = process.argv[3] ?? "message_start";

interface Usage {
  readonly input_tokens: number;
  readonly cache_read_input_tokens?: number;
  readonly cache_creation_input_tokens?: number;
}

interface Started {
  readonly kill: () => void;
  readonly done: Promise<void>;
}

/** One pass's process, `onLine` told each stream line with the milliseconds since it started. */
const start = (
  pass: ModelPass,
  nonce: string,
  onLine: (event: Record<string, unknown>, ms: number) => void,
): Started => {
  const request = claudeCodeRequest(
    pass,
    renderInput(smallFeatureInput),
    passMessage(pass, pass === "findings" ? smallFeatureIntent : null, undefined),
    MODEL,
  );
  const dir = mkdtempSync(join(tmpdir(), "cache-signal-"));
  for (const [name, content] of Object.entries(request.files)) {
    writeFileSync(join(dir, name), name.includes("system") ? `${nonce}\n\n${content}` : content);
  }
  const began = Date.now();
  const child = spawn("claude", [...request.args, "--include-partial-messages"], {
    cwd: dir,
    env: claudeEnv(process.env),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) onLine(JSON.parse(line), Date.now() - began);
  });
  child.stdin.end(request.stdin);
  const done = new Promise<void>((resolve) =>
    child.on("close", () => {
      rmSync(dir, { recursive: true, force: true });
      resolve();
    }),
  );
  return { kill: () => child.kill("SIGTERM"), done };
};

const eventType = (event: Record<string, unknown>): string | null => {
  if (event.type === "stream_event") {
    const inner = event.event as { type?: string } | undefined;
    return inner?.type ?? null;
  }
  return typeof event.type === "string" ? event.type : null;
};

const results: unknown[] = [];
for (let run = 1; run <= runs; run++) {
  const nonce = `Run ${Date.now()}-${Math.random().toString(36).slice(2)}.`;
  const times: Record<string, number> = {};
  let intentUsage: Usage | null = null;
  let findingsUsage: Usage | null = null;
  let findingsAt: number | null = null;
  let second: Started | null = null;
  const startSecond = (ms: number) => {
    if (second !== null) return;
    findingsAt = ms;
    second = start("findings", nonce, (event) => {
      if (eventType(event) !== "message_start" || findingsUsage !== null) return;
      findingsUsage = (event.event as { message: { usage: Usage } }).message.usage;
      second?.kill();
    });
  };
  const first = start("intent", nonce, (event, ms) => {
    const type = eventType(event);
    if (type === "message_start" && times.messageStart === undefined) {
      times.messageStart = ms;
      intentUsage = (event.event as { message: { usage: Usage } }).message.usage;
      if (signal === "message_start") startSecond(ms);
    }
    if (type === "content_block_delta" && times.firstDelta === undefined) {
      times.firstDelta = ms;
      if (signal === "first-delta") startSecond(ms);
    }
    if (type === "assistant" && times.firstAssistant === undefined) {
      times.firstAssistant = ms;
      if (signal === "assistant") startSecond(ms);
    }
    if (type === "result") times.result = ms;
  });
  await first.done;
  await (second as Started | null)?.done;
  const entry = { run, signal, times, findingsStartedAt: findingsAt, intentUsage, findingsUsage };
  console.log(JSON.stringify(entry));
  results.push(entry);
}
writeFileSync(join(OUT, `RESULTS-${signal}.json`), `${JSON.stringify(results, null, 2)}\n`);
