// Runs the fix check on real reviewed patch series through a signed-in Claude Code, as the server
// would, and scores it against the hand labels:
// node evals/fix-check-big/real-prs/run.ts [--yes] [--clone <url>=<dir>]... [--runs <n>] [--model <id>]
//   [--effort <low|medium|high>] [--series <slug>]... [--arm <name>]
// Each thread is one call with the server's input, prompt and transport, then the server's line
// check; a reviewer's threads share one input, the first call writing it to the cache. Without
// --yes it prints the size of each call and the estimated cost, and stops.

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
import { checkAnswer, Effort, type FixVerdict } from "../../../src/domain/review/index.ts";
import { scoreFixCheck } from "../../fix-check-score.ts";
import { quietLogger } from "../../harness.ts";
import { realSeries } from "./cases.ts";
import { type PreparedRealThread, prepareRealSeries } from "./load.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    /** `<repository URL>=<clone>`, for each repository the cases name. */
    clone: { type: "string", multiple: true, default: [] },
    runs: { type: "string", default: "2" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    series: { type: "string", multiple: true, default: [] },
    arm: { type: "string", default: "" },
    /** An arm: an outdated thread's call gets its lines as the reviewer saw them. */
    "then-lines": { type: "boolean", default: false },
  },
});
const effort = Effort.parse(values.effort);
const runs = Number(values.runs);
const { model } = values;
const arm = values.arm === "" ? `${model}-${effort}` : values.arm;

const chosen = realSeries.filter(
  (one) => values.series.length === 0 || values.series.includes(one.slug),
);
const clones = new Map(
  [
    "https://github.com/gitgitgadget/git=/home/user/data/ggg.git",
    "https://gitlab.com/gitlab-org/editor-extensions/gitlab-lsp=/home/user/data/lsp.git",
    "https://gitlab.com/gitlab-org/gitlab-vscode-extension=/home/user/data/vscode.git",
    ...values.clone,
  ].map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)] as const),
);
const prepared = chosen.map((series) => {
  const dir = clones.get(series.repository);
  if (dir === undefined) throw new Error(`No clone of ${series.repository}: pass --clone`);
  return prepareRealSeries(dir, series);
});

/** Bytes a token of this mix of C, shell and English takes, near enough for an estimate. */
const CHARS_PER_TOKEN = 3.3;
/** Sonnet's API prices, dollars a million tokens. */
const PRICE = { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 };
const OUTPUT_TOKENS_ESTIMATE = 600;

const charsOf = (one: PreparedRealThread) => ({
  shared:
    one.input === null ? 0 : fixCheckPrefix(one.input).length + FIX_CHECK_SYSTEM_PROMPT.length,
  thread: fixCheckMessage(one.checked).length,
});

let estimate = 0;
for (const { series, size, threads } of prepared) {
  console.log(
    `${series.slug}: PR ${size.prLines} changed lines in ${size.prFiles} files; since the review ` +
      `${size.sinceLines} lines in ${size.sinceHunks} hunks; ${threads.length} threads`,
  );
  const seen = new Set<string>();
  for (const one of threads) {
    const chars = charsOf(one);
    const tokens = (chars.shared + chars.thread) / CHARS_PER_TOKEN;
    const first = !seen.has(one.thread.reviewer);
    seen.add(one.thread.reviewer);
    const leftOut = one.input?.files.filter((file) => file.leftOut !== null).map((f) => f.path);
    estimate +=
      ((first ? PRICE.cacheWrite : PRICE.cacheRead) * (chars.shared / CHARS_PER_TOKEN) +
        PRICE.input * (chars.thread / CHARS_PER_TOKEN) +
        PRICE.output * OUTPUT_TOKENS_ESTIMATE) /
      1e6;
    console.log(
      `  ${one.thread.name}: ${chars.shared + chars.thread} chars (~${Math.round(tokens)} tokens)` +
        `${one.placed === null ? ", outdated" : ""}` +
        `${one.input === null ? ", CHANGES TOO LARGE" : ""}` +
        `${leftOut !== undefined && leftOut.length > 0 ? `, left out ${leftOut.join(", ")}` : ""}`,
    );
  }
}
const threads = prepared.flatMap((one) => one.threads);
console.log(
  `\n${threads.length} threads × ${runs} on ${model} at ${effort} effort: about $${(estimate * runs).toFixed(2)} at API prices.`,
);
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

interface Result {
  readonly name: string;
  readonly series: string;
  readonly reviewer: string;
  readonly run: number;
  readonly accepts: readonly FixVerdict[];
  readonly answered: FixVerdict | null;
  readonly kept: FixVerdict | null;
  /** Accepted as answered, mended by the line check (lines dropped or the verdict changed), or failed. */
  readonly lineCheck: "accepted" | "mended" | "failed";
  readonly reason: string | null;
  readonly problems: readonly string[];
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly outdated: boolean;
  readonly leftOut: readonly string[];
  readonly seconds: number;
  readonly chars: number;
  readonly costUsd: number | null;
  readonly tokens: {
    readonly input: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
  } | null;
  readonly error: string | null;
}

const results: Result[] = [];
for (let round = 1; round <= runs; round += 1) {
  for (const one of threads) {
    const chars = charsOf(one);
    const common = {
      name: one.thread.name,
      series: one.series.slug,
      reviewer: one.thread.reviewer,
      run: round,
      accepts: one.thread.accepts,
      outdated: one.placed === null,
      leftOut: one.input?.files.flatMap((file) => (file.leftOut === null ? [] : [file.path])) ?? [],
      chars: chars.shared + chars.thread,
    };
    if (one.input === null) {
      results.push({
        ...common,
        answered: null,
        kept: null,
        lineCheck: "failed",
        reason: null,
        problems: [],
        right: false,
        falseAddressed: false,
        seconds: 0,
        costUsd: null,
        tokens: null,
        error: "The changes since your review are too large to check",
      });
      continue;
    }
    const started = Date.now();
    const thread =
      values["then-lines"] && one.checked.linesThen === null
        ? { ...one.checked, linesThen: one.atReview }
        : one.checked;
    const called = await checker.check(one.input, thread);
    const seconds = (Date.now() - started) / 1000;
    if (!called.ok) {
      console.log(`${one.thread.name} #${round}: failed, ${called.error.message}`);
      results.push({
        ...common,
        answered: null,
        kept: null,
        lineCheck: "failed",
        reason: null,
        problems: [],
        right: false,
        falseAddressed: false,
        seconds,
        costUsd: null,
        tokens: null,
        error: called.error.message,
      });
      continue;
    }
    const checked = checkAnswer(
      called.value.answer,
      one.reviewThread,
      one.delta,
      one.files,
      one.gone,
    );
    const score = scoreFixCheck(checked.verdict, one.thread.accepts);
    const { usage } = called.value;
    console.log(
      `${one.thread.name} #${round}: ${called.value.answer.verdict} → ${checked.verdict} ` +
        `(${score.right ? "right" : "wrong"}${score.falseAddressed ? ", FALSE ADDRESSED" : ""}), ` +
        `${seconds.toFixed(1)} s, $${(usage.costUsd ?? 0).toFixed(3)} — ${checked.reason}`,
    );
    results.push({
      ...common,
      answered: called.value.answer.verdict,
      kept: checked.verdict,
      lineCheck: checked.problems.length === 0 ? "accepted" : "mended",
      reason: checked.reason,
      problems: checked.problems,
      ...score,
      seconds,
      costUsd: usage.costUsd,
      tokens: {
        input: usage.inputTokens,
        cacheRead: usage.cacheReadTokens,
        cacheWrite: usage.cacheWriteTokens,
        output: usage.outputTokens,
      },
      error: null,
    });
  }
}

const right = results.filter((one) => one.right).length;
const falseAddressed = results.filter((one) => one.falseAddressed);
const cost = results.reduce((sum, one) => sum + (one.costUsd ?? 0), 0);
const seconds = results
  .filter((one) => one.error === null)
  .map((one) => one.seconds)
  .sort((a, b) => a - b);
const at = (share: number) =>
  seconds[Math.min(seconds.length - 1, Math.floor(seconds.length * share))] ?? 0;
console.log(
  `\n${arm}: right ${right} / ${results.length}, false addressed ${falseAddressed.length}` +
    `${falseAddressed.map((one) => ` ${one.name}#${one.run}`).join(",")}, ` +
    `median ${at(0.5).toFixed(1)} s, p90 ${at(0.9).toFixed(1)} s, $${cost.toFixed(3)} at API prices, ` +
    `$${(cost / Math.max(1, results.length)).toFixed(3)} a thread`,
);

const folder = new URL("./results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const file = new URL(`${arm}.json`, folder);
writeFileSync(
  file,
  `${JSON.stringify(
    {
      arm,
      model,
      effort,
      runs,
      claudeCode: status.version,
      at: new Date().toISOString(),
      sizes: prepared.map(({ series, size }) => ({ series: series.slug, ...size })),
      results,
    },
    null,
    2,
  )}\n`,
);
console.log(`Wrote ${file.pathname}`);
