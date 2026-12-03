// Whether a question about a finding can read the findings pass's prompt cache on Claude Code:
// node evals/spikes/finding-chat/claude-code.ts
// Spends the reviewer's plan: one findings pass on small-feature through Claude Code on Sonnet 5.5,
// then the same question asked four ways, each its own process:
//   same-prefix    the pass's system prompt and schema, the schema with a clarification variant
//   follow-up      the same, a second question with the first exchange in the message
//   plain-text     the pass's system prompt, no schema: the answer is the result's text
//   resume         `--resume` of the findings pass's own saved session, with its schema
// A fresh line at the start of the system prompt makes the run's prefix new. The findings pass
// alone saves its session, under a directory of its own, removed at the end. Writes RESULTS.json.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  claudeCodeArgs,
  claudeCodeSystemPrompt,
  STREAMED_ANSWER_ENV,
  SYSTEM_PROMPT_FILE,
} from "../../../src/adapters/model/claude/claude-code-request.ts";
import { claudeEnv } from "../../../src/adapters/model/claude/run-claude.ts";
import { toStrictJsonSchema } from "../../../src/adapters/model/shared/output-schema.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { smallFeatureInput } from "../../../src/application/testing/index.ts";
import { FindingDraft, IntentDraft } from "../../../src/domain/review/index.ts";

const MODEL = "claude-sonnet-5-5";
const OUT = new URL("./", import.meta.url).pathname;

// The review's union with one more variant, as the product would send it to every pass.
const ChatUnion = z.object({
  answer: z.discriminatedUnion("pass", [
    z.object({ pass: z.literal("intent"), intent: IntentDraft }),
    z.object({ pass: z.literal("findings"), findings: z.array(FindingDraft) }),
    z.object({ pass: z.literal("clarification"), answer: z.string() }),
  ]),
});
const SCHEMA = toStrictJsonSchema(ChatUnion);

const nonce = `Run ${Date.now()}-${Math.random().toString(36).slice(2)}.`;
const systemPrompt = `${nonce}\n\n${claudeCodeSystemPrompt(renderInput(smallFeatureInput))}`;

interface Usage {
  readonly input_tokens: number;
  readonly cache_read_input_tokens?: number;
  readonly cache_creation_input_tokens?: number;
  readonly output_tokens?: number;
}

interface Ran {
  readonly ms: number;
  /** The first request's usage: what its prompt read from the cache and wrote to it. */
  readonly firstUsage: Usage | null;
  readonly result: Record<string, unknown> | null;
  readonly tools: readonly string[];
}

const run = (
  args: readonly string[],
  stdin: string,
  dir: string,
  env: Record<string, string> = {},
): Promise<Ran> => {
  writeFileSync(join(dir, SYSTEM_PROMPT_FILE), systemPrompt);
  const began = Date.now();
  const child = spawn("claude", args, {
    cwd: dir,
    env: { ...claudeEnv(process.env), ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let firstUsage: Usage | null = null;
  let result: Record<string, unknown> | null = null;
  let tools: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line) as Record<string, unknown>;
      if (event.type === "system" && event.subtype === "init") tools = event.tools as string[];
      const inner = event.event as { type?: string; message?: { usage: Usage } } | undefined;
      if (inner?.type === "message_start" && firstUsage === null) {
        firstUsage = inner.message?.usage ?? null;
      }
      if (event.type === "result") result = event;
    }
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  child.stdin.end(stdin);
  return new Promise((resolve) =>
    child.on("close", (code) => {
      if (code !== 0) console.error(`claude exited ${code}: ${stderr}`);
      resolve({ ms: Date.now() - began, firstUsage, result, tools });
    }),
  );
};

const summary = (name: string, ran: Ran) => {
  const usage = (ran.result?.usage ?? {}) as Usage;
  const structured = ran.result?.structured_output as { answer?: { answer?: string } } | undefined;
  return {
    name,
    seconds: ran.ms / 1000,
    tools: ran.tools,
    firstRequest: {
      cacheRead: ran.firstUsage?.cache_read_input_tokens ?? 0,
      cacheWrite: ran.firstUsage?.cache_creation_input_tokens ?? 0,
      input: ran.firstUsage?.input_tokens ?? 0,
    },
    total: {
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
      input: usage.input_tokens,
      output: usage.output_tokens ?? 0,
    },
    turns: ran.result?.num_turns,
    costUsd: ran.result?.total_cost_usd,
    answer: structured?.answer?.answer ?? ran.result?.result ?? null,
  };
};

const chatMessage = (finding: unknown, question: string, earlier: string[] = []): string =>
  [
    'The reviewer asks about one of the findings on this pull request. Answer them in plain words, in at most 120 words, from the code in the data: say what the code shows, and say so when the data doesn\'t settle it. When their point holds and the finding is wrong, say that. Answer with the pass "clarification".',
    "",
    "<finding>",
    JSON.stringify(finding),
    "</finding>",
    ...(earlier.length === 0 ? [] : ["", "<conversation>", ...earlier, "</conversation>"]),
    "",
    "<question>",
    question,
    "</question>",
  ].join("\n");

const plainMessage = (finding: unknown, question: string): string =>
  chatMessage(finding, question).replace(' Answer with the pass "clarification".', "");

const QUESTION = "Isn't this already handled by the caller? Show me where it would actually break.";
const FOLLOW_UP = "OK, and what's the smallest change that fixes it?";

const results: unknown[] = [];

// The findings pass, as megareviewer runs it but with the chat variant, and its session saved.
const sessionId = randomUUID();
const passDir = realpathSync(mkdtempSync(join(tmpdir(), "finding-chat-pass-")));
const passArgs = claudeCodeArgs(MODEL, "high", SCHEMA).filter(
  (arg) => arg !== "--no-session-persistence",
);
const pass = await run(
  [...passArgs, "--session-id", sessionId],
  passMessage("findings", undefined),
  passDir,
  STREAMED_ANSWER_ENV,
);
results.push(summary("findings-pass", pass));
const findings =
  (pass.result?.structured_output as { answer?: { findings?: unknown[] } } | undefined)?.answer
    ?.findings ?? [];
const finding = findings[0];
if (finding === undefined) throw new Error("The findings pass found nothing to ask about");
console.log(JSON.stringify(results.at(-1)));

const made: string[] = [];
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "finding-chat-"));
  made.push(dir);
  return dir;
};
const chatArgs = claudeCodeArgs(MODEL, "medium", SCHEMA);

const samePrefix = await run(
  chatArgs,
  chatMessage(finding, QUESTION),
  fresh(),
  STREAMED_ANSWER_ENV,
);
results.push(summary("same-prefix", samePrefix));
console.log(JSON.stringify(results.at(-1)));

const firstAnswer = String(
  (samePrefix.result?.structured_output as { answer?: { answer?: string } })?.answer?.answer ?? "",
);
const followUp = await run(
  chatArgs,
  chatMessage(finding, FOLLOW_UP, [
    `<reviewer>${QUESTION}</reviewer>`,
    `<you>${firstAnswer}</you>`,
  ]),
  fresh(),
  STREAMED_ANSWER_ENV,
);
results.push(summary("follow-up", followUp));
console.log(JSON.stringify(results.at(-1)));

// No --json-schema: no StructuredOutput tool, so the tools before the system prompt differ.
const plainArgs = chatArgs
  .filter((_, i) => chatArgs[i - 1] !== "--json-schema")
  .filter((arg) => arg !== "--json-schema")
  .map((arg, i, all) => (all[i - 1] === "--max-turns" ? "1" : arg));
const plain = await run(plainArgs, plainMessage(finding, QUESTION), fresh());
results.push(summary("plain-text", plain));
console.log(JSON.stringify(results.at(-1)));

// The findings pass's own session, resumed where it ran, with the pass's schema and tools.
const resumed = await run(
  [...claudeCodeArgs(MODEL, "medium", SCHEMA), "--resume", sessionId].filter(
    (arg) => arg !== "--no-session-persistence",
  ),
  chatMessage(finding, QUESTION),
  passDir,
  STREAMED_ANSWER_ENV,
);
results.push(summary("resume", resumed));
console.log(JSON.stringify(results.at(-1)));

const projectDir = join(homedir(), ".claude", "projects", passDir.replace(/[^a-zA-Z0-9]/g, "-"));
const saved = existsSync(projectDir);
rmSync(projectDir, { recursive: true, force: true });
for (const dir of [passDir, ...made]) rmSync(dir, { recursive: true, force: true });

writeFileSync(
  join(OUT, "RESULTS.json"),
  `${JSON.stringify({ model: MODEL, finding, sessionSavedAt: saved ? projectDir : null, results }, null, 2)}\n`,
);
