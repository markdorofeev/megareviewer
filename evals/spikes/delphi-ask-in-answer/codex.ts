// One mechanics check on Codex: the consumers shape through `codex exec`, then `codex exec resume`
// of the same thread with the hits, as a pass that asks to read is resumed.
// node evals/spikes/delphi-ask-in-answer/codex.ts [variant]
// Spends the reviewer's ChatGPT plan (GPT-6 Luna). Streams go to evals/results/delphi-ask-in-answer/.
import { writeFileSync } from "node:fs";
import { parseCodexStream, toolOf } from "../../../src/adapters/model/codex/codex-output.ts";
import { codexRequest, SCHEMA_FILE } from "../../../src/adapters/model/codex/codex-request.ts";
import { createRunCodex } from "../../../src/adapters/model/codex/run-codex.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { analysisInput, REPOSITORY, type VariantName } from "./fixture.ts";
import {
  afterSearch,
  CONSUMERS,
  OFFER,
  parseAnswer,
  runSearches,
  type Searched,
  searchBlock,
  searchingSchema,
} from "./search.ts";

const OUT = new URL("../../results/delphi-ask-in-answer/", import.meta.url).pathname;
const MODEL = "gpt-6-luna";
const variant = (process.argv[2] ?? "rename") as VariantName;

const rendered = renderInput(await analysisInput(variant));
const message = `${passMessage("findings", undefined)}\n\n${OFFER}\n${CONSUMERS}`;
const request = codexRequest("findings", rendered, message, MODEL, { reads: true });
const files = { ...request.files, [SCHEMA_FILE]: JSON.stringify(searchingSchema) };

const run = createRunCodex({ timeoutMs: 15 * 60 * 1000 });
const rounds: { lines: readonly string[]; ms: number }[] = [];
const searched: Searched[] = [];
let asked = 0;
let tool: string | null = null;
let started = Date.now();

await run(request.args, {
  stdin: request.stdin,
  files,
  dirs: request.dirs,
  links: request.links,
  env: request.env,
  onLine(line) {
    // The Codex lockdown: any item but reasoning, a message or an error stops the pass.
    tool ??= toolOf(line);
    return tool === null ? "continue" : "stop";
  },
  async next(ran) {
    rounds.push({ lines: ran.lines, ms: Date.now() - started });
    const stream = parseCodexStream(ran.lines);
    const parsed = stream.message === null ? null : parseAnswer(JSON.parse(stream.message));
    if (parsed?.kind !== "search" || stream.threadId === null || asked >= 2 || tool !== null) {
      return null;
    }
    asked += 1;
    const searchStarted = Date.now();
    searched.push(...(await runSearches(parsed.queries, REPOSITORY)));
    console.log(`searches ${Date.now() - searchStarted} ms`);
    started = Date.now();
    return request.resume(stream.threadId, `${searchBlock(searched)}\n\n${afterSearch(asked)}`);
  },
});

let before = { input: 0, cached: 0, output: 0 };
for (const [index, round] of rounds.entries()) {
  writeFileSync(`${OUT}codex-${variant}-r${index + 1}.jsonl`, `${round.lines.join("\n")}\n`);
  const stream = parseCodexStream(round.lines);
  const usage = stream.usage;
  const now = {
    input: (usage?.inputTokens ?? 0) + (usage?.cacheReadTokens ?? 0),
    cached: usage?.cacheReadTokens ?? 0,
    output: usage?.outputTokens ?? 0,
  };
  console.log(
    `round ${index + 1}: ${(round.ms / 1000).toFixed(1)} s, thread ${stream.threadId}, input ${now.input - before.input} (cached ${now.cached - before.cached}), output ${now.output - before.output}, failure ${stream.failure}, tools ${JSON.stringify(stream.tools)}`,
  );
  before = now;
  console.log(`  answer ${stream.message?.slice(0, 1500)}`);
}
console.log(`tool used: ${tool}`);
for (const { query, all, kept } of searched) {
  console.log(
    `query ${JSON.stringify(query)}: ${kept.map((hit) => `${hit.key.split("/").at(-1)}/${hit.path}`).join(", ")} (of ${all.length})`,
  );
}
