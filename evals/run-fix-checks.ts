// Runs the fix check's golden set through a signed-in Claude Code, keeps what the server would
// keep, and scores it: node evals/run-fix-checks.ts [--yes] [--runs <n>] [--model <id>] [--effort <low|medium|high>] [--record]
// It spends the plan's usage limits, so without --yes it says what it would run and stops. Each
// case is one thread's call, as the server makes it, then the server's own line check; the
// verdict that's left is scored against the case's label, and an addressed the label doesn't
// accept is counted apart. The report goes to evals/reports/<date>/fix-check.md. --record writes
// the first case's call to the Claude Code transport's fixtures, keeping the fields it reads.

import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  claudeCodeFixCheckWindow,
  claudeCodeStatus,
  createClaudeCodeOneCall,
  createRunClaude,
  FIX_CHECK_CALL,
  fixCheckerOn,
  type RunClaude,
} from "../src/adapters/model/index.ts";
import { FIX_CHECK_EFFORT } from "../src/adapters/model/shared/fix-check-call.ts";
import { checkAnswer, Effort, type FixVerdict } from "../src/domain/review/index.ts";
import { S1_SYSTEM_PROMPT } from "./fix-check-big/s1-arm.ts";
import { fixCheckCases } from "./fix-check-cases.ts";
import { prepareFixCheck, scoreFixCheck } from "./fix-check-score.ts";
import { quietLogger } from "./harness.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    runs: { type: "string", default: "1" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    record: { type: "boolean", default: false },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    /** "s1" sends the S1 arm's instructions, measured and never shipped. */
    arm: { type: "string", default: "product" },
  },
});
if (values.arm !== "product" && values.arm !== "s1") throw new Error(`No arm ${values.arm}`);
const effort = Effort.parse(values.effort);
const runs = Number(values.runs);
const model = values.model;
console.log(
  `${fixCheckCases.length} cases × ${runs}, the fix check on Claude Code with ${model} at ${effort} effort: one call each, out of the plan's usage limits.`,
);
if (!values.yes) {
  console.log("Nothing was run. Pass --yes to run it.");
  process.exit(1);
}

const base = createRunClaude();
const status = await claudeCodeStatus(base);
if (status.state !== "signed-in") {
  console.error(`Claude Code needs to be signed in; it's ${status.state}.`);
  process.exit(1);
}

/** Each run's lines, to record the first. */
const lines: string[][] = [];
const run: RunClaude = async (args, options = {}) => {
  const kept: string[] = [];
  lines.push(kept);
  return base(args, {
    ...options,
    onLine: (line) => {
      kept.push(line);
      return options.onLine?.(line) ?? "continue";
    },
  });
};
const checker = fixCheckerOn(
  createClaudeCodeOneCall({
    run,
    billing: status.billing,
    model,
    logger: quietLogger((line) => console.error(line)),
  }),
  claudeCodeFixCheckWindow(model),
  {
    ...FIX_CHECK_CALL,
    effort,
    ...(values.arm === "s1" ? { systemPrompt: S1_SYSTEM_PROMPT } : {}),
  },
);

interface Result {
  readonly name: string;
  readonly run: number;
  readonly accepts: readonly FixVerdict[];
  readonly answered: FixVerdict | null;
  readonly kept: FixVerdict | null;
  readonly reason: string | null;
  readonly problems: readonly string[];
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly seconds: number;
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
  for (const evalCase of fixCheckCases) {
    const prepared = prepareFixCheck(evalCase);
    const started = Date.now();
    const called = await checker.check(prepared.input, prepared.checked);
    const seconds = (Date.now() - started) / 1000;
    if (!called.ok) {
      console.log(`${evalCase.name} #${round}: failed, ${called.error.message}`);
      results.push({
        name: evalCase.name,
        run: round,
        accepts: evalCase.accepts,
        answered: null,
        kept: null,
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
      prepared.thread,
      prepared.delta,
      prepared.files,
      prepared.gone,
    );
    const score = scoreFixCheck(checked.verdict, evalCase.accepts);
    console.log(
      `${evalCase.name} #${round}: ${called.value.answer.verdict} → ${checked.verdict} ` +
        `(${score.right ? "right" : "wrong"}${score.falseAddressed ? ", FALSE ADDRESSED" : ""}), ` +
        `${seconds.toFixed(1)} s — ${checked.reason}`,
    );
    results.push({
      name: evalCase.name,
      run: round,
      accepts: evalCase.accepts,
      answered: called.value.answer.verdict,
      kept: checked.verdict,
      reason: checked.reason,
      problems: checked.problems,
      ...score,
      seconds,
      costUsd: called.value.usage.costUsd,
      tokens: {
        input: called.value.usage.inputTokens,
        cacheRead: called.value.usage.cacheReadTokens,
        cacheWrite: called.value.usage.cacheWriteTokens,
        output: called.value.usage.outputTokens,
      },
      error: null,
    });
  }
}

const right = results.filter((one) => one.right).length;
const falseAddressed = results.filter((one) => one.falseAddressed).length;
const failed = results.filter((one) => one.error !== null).length;
const cost = results.reduce((sum, one) => sum + (one.costUsd ?? 0), 0);
const sum = (pick: (tokens: NonNullable<Result["tokens"]>) => number) =>
  results.reduce((total, one) => total + (one.tokens === null ? 0 : pick(one.tokens)), 0);
const tokens = {
  input: sum((one) => one.input),
  cacheRead: sum((one) => one.cacheRead),
  cacheWrite: sum((one) => one.cacheWrite),
  output: sum((one) => one.output),
};
const seconds = results.map((one) => one.seconds).sort((a, b) => a - b);
const median = seconds[Math.floor(seconds.length / 2)] ?? 0;
console.log(
  `\nright ${right} / ${results.length}, false addressed ${falseAddressed}, failed ${failed}, ` +
    `$${cost.toFixed(3)} at API prices`,
);

const now = new Date().toISOString();
const day = now.slice(0, 10);
const folder = new URL(`./reports/${day}/`, import.meta.url);
mkdirSync(folder, { recursive: true });
const rows = results.map(
  (one) =>
    `| ${one.name} | ${one.run} | ${one.accepts.join(", ")} | ${one.answered ?? "—"} | ${one.kept ?? "—"} | ${
      one.error === null
        ? one.right
          ? "right"
          : one.falseAddressed
            ? "**false addressed**"
            : "wrong"
        : `failed: ${one.error}`
    } | ${one.seconds.toFixed(1)} | ${(one.reason ?? "").replaceAll("|", "\\|")} |`,
);
writeFileSync(
  new URL(`fix-check-${effort}${values.arm === "s1" ? "-s1" : ""}.md`, folder),
  `# The fix check's evals

Measured ${now} with \`node evals/run-fix-checks.ts --yes --runs ${runs} --effort ${effort}${values.arm === "s1" ? " --arm s1" : ""}\`: ${fixCheckCases.length} cases, the fix check through Claude Code ${status.version ?? ""} on ${model}, ${effort} effort, one call a case and run, each answer through the server's line check (\`checkAnswer\`).

| | |
|---|---|
| Right | ${right} / ${results.length} |
| False *addressed* | ${falseAddressed} |
| Failed calls | ${failed} |
| Cost at API prices | $${cost.toFixed(3)} |
| Tokens | ${tokens.input} in, ${tokens.cacheRead} read from the cache, ${tokens.cacheWrite} written to it, ${tokens.output} out |
| Seconds a call | median ${median.toFixed(1)}, longest ${(seconds.at(-1) ?? 0).toFixed(1)} |

| Case | Run | Accepts | Answered | Kept | Score | Seconds | Reason |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`,
);
console.log(`Wrote ${new URL(`fix-check-${effort}.md`, folder).pathname}`);

if (values.record) {
  const kept = (lines[0] ?? []).flatMap((line): Record<string, unknown>[] => {
    const event = JSON.parse(line) as Record<string, unknown>;
    if (event.type === "system" && event.subtype === "init") {
      const { type, subtype, tools, mcp_servers, apiKeySource, claude_code_version } = event;
      return [{ type, subtype, tools, mcp_servers, apiKeySource, claude_code_version }];
    }
    if (event.type === "stream_event") return [{ type: event.type, event: event.event }];
    if (event.type === "result") {
      const { type, subtype, is_error, result, structured_output, stop_reason } = event;
      const { total_cost_usd, usage, num_turns } = event;
      return [
        {
          type,
          subtype,
          is_error,
          result,
          structured_output,
          stop_reason,
          total_cost_usd,
          usage,
          num_turns,
        },
      ];
    }
    if (event.type === "assistant") {
      const message = event.message as Record<string, unknown>;
      const { model: served, role, content, stop_reason, usage } = message;
      return [{ type: event.type, message: { model: served, role, content, stop_reason, usage } }];
    }
    return [];
  });
  const file = new URL(
    "../src/adapters/model/claude/fixtures/claude-code/fix-check.jsonl",
    import.meta.url,
  );
  writeFileSync(file, `${kept.map((event) => JSON.stringify(event)).join("\n")}\n`);
  console.log(`Wrote ${file.pathname}`);
}
