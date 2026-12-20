// Runs the fix check on the reviewer-signal threads through a signed-in Claude Code, as the server
// would, and saves every call: node evals/fix-check-big/reviewer-signals/run.ts [--yes] [--runs <n>]
//   [--model <id>] [--effort <low|medium|high>] [--thread <name>]... [--out <name>]
// Each thread is one call with the server's input, prompt and transport, then the server's line
// check; a reviewer's threads on an MR share one input, the first call writing it to the cache, the
// others after it. Without --yes it prints each call's size and the estimated cost, and stops.
// Adapted from the real-prs session's run.ts.

import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  claudeCodeFixCheckWindow,
  claudeCodeStatus,
  createClaudeCodeOneCall,
  createRunClaude,
  FIX_CHECK_CALL,
  fixCheckerOn,
} from "../../../src/adapters/model/index.ts";
import { FIX_CHECK_EFFORT } from "../../../src/adapters/model/shared/fix-check-call.ts";
import {
  FIX_CHECK_SYSTEM_PROMPT,
  fixCheckMessage,
  fixCheckPrefix,
} from "../../../src/adapters/model/shared/prompts/fix-check.ts";
import { checkAnswer, Effort } from "../../../src/domain/review/index.ts";
import { quietLogger } from "../../harness.ts";
import { loadThreads, type PreparedThread, prepareThreads } from "./prepare.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    runs: { type: "string", default: "2" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    thread: { type: "string", multiple: true, default: [] },
    out: { type: "string", default: "" },
    /** The labeled threads to run: threads.json, or negatives.json from negatives.ts. */
    threads: { type: "string", default: "./threads.json" },
    "max-usd": { type: "string", default: "25" },
  },
});
const effort = Effort.parse(values.effort);
const runs = Number(values.runs);
const { model } = values;
const out = values.out === "" ? `${model}-${effort}` : values.out;

const chosen = loadThreads(values.threads).filter(
  (one) => values.thread.length === 0 || values.thread.includes(one.name),
);
// Rounds together, so each round's first call writes the cache the others read.
const prepared = prepareThreads(chosen).sort((a, b) => a.round.localeCompare(b.round));

/** Bytes a token takes for this mix of code and English, near enough for an estimate. */
const CHARS_PER_TOKEN = 3.3;
/** Sonnet's API prices, dollars a million tokens. */
const PRICE = { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 };
const OUTPUT_TOKENS_ESTIMATE = 600;

const charsOf = (one: PreparedThread) => ({
  shared:
    one.input === null ? 0 : fixCheckPrefix(one.input).length + FIX_CHECK_SYSTEM_PROMPT.length,
  thread: fixCheckMessage(one.checked).length,
});

let estimate = 0;
const seen = new Set<string>();
for (const one of prepared) {
  const chars = charsOf(one);
  const first = !seen.has(one.round);
  seen.add(one.round);
  if (one.problem === null) {
    estimate +=
      ((first ? PRICE.cacheWrite : PRICE.cacheRead) * (chars.shared / CHARS_PER_TOKEN) +
        PRICE.input * (chars.thread / CHARS_PER_TOKEN) +
        PRICE.output * OUTPUT_TOKENS_ESTIMATE) /
      1e6;
  }
  console.log(
    `${one.thread.name} [${one.thread.label}]: PR ${one.prLines} lines, since ${one.sinceLines}; ` +
      `${chars.shared + chars.thread} chars (~${Math.round((chars.shared + chars.thread) / CHARS_PER_TOKEN)} tokens)` +
      `${one.outdated ? ", outdated" : ""}${one.leftOut.length > 0 ? `, left out ${one.leftOut.join(", ")}` : ""}` +
      `${one.problem === null ? "" : `, SKIPPED: ${one.problem}`}`,
  );
}
const runnable = prepared.filter((one) => one.problem === null);
console.log(
  `\n${runnable.length} of ${prepared.length} threads × ${runs} on ${model} at ${effort} effort: about $${(estimate * runs).toFixed(2)} at API prices.`,
);
if (estimate * runs > Number(values["max-usd"])) {
  console.log(`That's over the $${values["max-usd"]} limit: nothing was run.`);
  process.exit(1);
}
if (!values.yes) {
  console.log("Nothing was run. Pass --yes to run it.");
  process.exit(1);
}

const run = createRunClaude();
const status = await claudeCodeStatus(run);
if (status.state !== "signed-in") {
  console.error(`Claude Code needs to be signed in; it's ${status.state}.`);
  process.exit(1);
}
const checker = fixCheckerOn(
  createClaudeCodeOneCall({
    run,
    billing: status.billing,
    model,
    logger: quietLogger((line) => console.error(line)),
  }),
  claudeCodeFixCheckWindow(model),
  { ...FIX_CHECK_CALL, effort },
);

const results: Record<string, unknown>[] = [];
const folder = new URL("./results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const save = () =>
  writeFileSync(
    new URL(`${out}.json`, folder),
    `${JSON.stringify({ model, effort, claudeCode: status.version, results }, null, 1)}\n`,
  );

for (let round = 1; round <= runs; round += 1) {
  for (const one of runnable) {
    if (one.input === null || one.delta === null) continue;
    const chars = charsOf(one);
    const started = Date.now();
    const called = await checker.check(one.input, one.checked);
    const seconds = (Date.now() - started) / 1000;
    const base = {
      name: one.thread.name,
      project: one.thread.project,
      round: one.round,
      run: round,
      label: one.thread.label,
      outdated: one.outdated,
      leftOut: one.leftOut,
      prLines: one.prLines,
      sinceLines: one.sinceLines,
      chars: chars.shared + chars.thread,
      seconds,
    };
    if (!called.ok) {
      console.log(`${one.thread.name} #${round}: failed, ${called.error.message}`);
      results.push({ ...base, error: called.error.message });
      save();
      continue;
    }
    const checked = checkAnswer(
      called.value.answer,
      one.reviewThread,
      one.delta,
      one.files,
      one.gone,
    );
    const lineCheck =
      checked.verdict !== called.value.answer.verdict
        ? "mended-verdict"
        : checked.problems.length > 0
          ? "mended-lines"
          : "accepted";
    console.log(
      `${one.thread.name} #${round} [${one.thread.label}]: ${called.value.answer.verdict} → ${checked.verdict}` +
        ` (${lineCheck}), ${seconds.toFixed(1)} s, $${(called.value.usage.costUsd ?? 0).toFixed(3)} — ${checked.reason}`,
    );
    results.push({
      ...base,
      answered: called.value.answer.verdict,
      kept: checked.verdict,
      reason: checked.reason,
      lines: checked.lines,
      problems: checked.problems,
      lineCheck,
      costUsd: called.value.usage.costUsd,
      tokens: {
        input: called.value.usage.inputTokens,
        cacheRead: called.value.usage.cacheReadTokens,
        cacheWrite: called.value.usage.cacheWriteTokens,
        output: called.value.usage.outputTokens,
      },
      error: null,
    });
    save();
  }
}
console.log(`Wrote ${new URL(`${out}.json`, folder).pathname}`);
