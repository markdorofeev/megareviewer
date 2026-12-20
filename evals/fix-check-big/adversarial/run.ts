// The fix check on big PRs, hard cases: node evals/fix-check-big/adversarial/run.ts
//   [--yes] [--runs <n>] [--arm product|hardened|lines-then]... [--scenario <name>]...
//   [--effort low|medium|high] [--model <id>] [--force-left-out]
// Each scenario is one server round: the threads share the input `checkFixes` would build, and
// each is one call through the product's checker on the signed-in Claude Code, then the server's
// line check. A thread the server fails without a call (its file left out, or the changes too
// large) is recorded as that, unless --force-left-out calls it anyway. Without --yes it prints
// the rounds' sizes and the estimate at API prices and stops. Results go to results/<time>.json.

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
import type { FixCheckInput } from "../../../src/application/ports/index.ts";
import { checkAnswer, Effort, type FixVerdict } from "../../../src/domain/review/index.ts";
import { scoreFixCheck } from "../../fix-check-score.ts";
import { quietLogger } from "../../harness.ts";
import { S1_SYSTEM_PROMPT } from "../s1-arm.ts";
import { inputOfPlan } from "../sized.ts";
import { ARMS, type Arm, HARDENED_SYSTEM_PROMPT } from "./arms.ts";

/** The instructions an arm sends: the product's but for the arms that change them. */
const systemPromptOf = (arm: Arm): string =>
  arm === "hardened"
    ? HARDENED_SYSTEM_PROMPT
    : arm === "s1"
      ? S1_SYSTEM_PROMPT
      : FIX_CHECK_SYSTEM_PROMPT;

import { type PreparedRound, prepareRound } from "./prepare.ts";
import { scenarios } from "./scenarios.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    runs: { type: "string", default: "2" },
    arm: { type: "string", multiple: true, default: ["product"] },
    scenario: { type: "string", multiple: true },
    model: { type: "string", default: "claude-sonnet-5-5" },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    "force-left-out": { type: "boolean", default: false },
  },
});
const effort = Effort.parse(values.effort);
const runs = Number(values.runs);
const arms = values.arm.map((arm): Arm => {
  const known = ARMS.find((one) => one === arm);
  if (known === undefined) throw new Error(`No arm ${arm}: ${ARMS.join(", ")}`);
  return known;
});
const chosen = scenarios.filter(
  (one) => values.scenario === undefined || values.scenario.includes(one.name),
);
const force = values["force-left-out"];

/** Sonnet 5.5's API prices, per million tokens. */
const PRICE = { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 };
/** Characters a token, for code: calibrate-claude-code.ts measured about this. */
const CHARS_PER_TOKEN = 3.3;
/** Claude Code's own system prompt and tools, which a call carries besides the fix check's. */
const OVERHEAD_TOKENS = 4_000;

const rounds = chosen.map((scenario) => {
  const started = Date.now();
  const round = prepareRound(scenario);
  return { round, buildSeconds: (Date.now() - started) / 1000 };
});

const estimate = (round: PreparedRound, systemPrompt: string): number => {
  const tokensOf = (input: FixCheckInput) =>
    (fixCheckPrefix(input).length + systemPrompt.length) / CHARS_PER_TOKEN + OVERHEAD_TOKENS;
  const shared = round.threads.filter((one) => one.plan.kind === "shared").length;
  const own = round.threads.flatMap((one) =>
    one.plan.kind === "own"
      ? [one.plan.input]
      : force && one.plan.kind === "failed"
        ? [round.unfitted]
        : [],
  );
  const sharedTokens = round.input === null ? tokensOf(round.unfitted) : tokensOf(round.input);
  return (
    ((shared === 0
      ? 0
      : sharedTokens * PRICE.cacheWrite + (shared - 1) * sharedTokens * PRICE.cacheRead) +
      own.reduce((sum, input) => sum + tokensOf(input) * PRICE.cacheWrite, 0) +
      (shared + own.length) * 1_500 * PRICE.output) /
    1_000_000
  );
};

let total = 0;
for (const { round, buildSeconds } of rounds) {
  const prefix = round.input === null ? null : fixCheckPrefix(round.input).length;
  const leftOut = (round.input?.files ?? []).filter((file) => file.leftOut === "too-large");
  console.log(
    `${round.scenario.name}: PR ${round.sizes.prChangedLines} changed lines, push ${round.sizes.pushChangedLines}; ` +
      `${round.sizes.changedHunks} changed and ${round.sizes.newHunks} new hunks; ` +
      `input ${prefix === null ? "too large to share: threads get their own" : `${prefix} chars`}` +
      `${leftOut.length > 0 ? `, left out: ${leftOut.map((file) => file.path).join(", ")}` : ""}; built in ${buildSeconds.toFixed(1)} s`,
  );
  for (const one of round.threads) {
    console.log(
      `  ${one.spec.id}: ${one.thread.line === null ? "outdated (no line)" : `line ${one.thread.line}`}` +
        `${one.plan.kind === "failed" ? `, fails without a call: ${one.plan.error}` : one.plan.kind === "own" ? `, its own input: ${fixCheckPrefix(one.plan.input).length} chars, the changes on ${one.plan.input.leftOutChanges?.length ?? 0} files left out` : ""}`,
    );
  }
  for (const arm of arms) {
    total += runs * estimate(round, systemPromptOf(arm));
  }
}
console.log(
  `\n${arms.join(", ")} × ${runs} runs, ${values.model} at ${effort} effort: about $${total.toFixed(2)} at API prices, if no run reads another's cache.`,
);
if (!values.yes) {
  console.log("Nothing was run. Pass --yes to run it.");
  process.exit(0);
}

const runClaude = createRunClaude();
const status = await claudeCodeStatus(runClaude);
if (status.state !== "signed-in") {
  console.error(`Claude Code needs to be signed in; it's ${status.state}.`);
  process.exit(1);
}
const transport = createClaudeCodeOneCall({
  run: runClaude,
  billing: status.billing,
  model: values.model,
  logger: quietLogger((line) => console.error(line)),
});
const checkerFor = (arm: Arm) =>
  fixCheckerOn(transport, claudeCodeFixCheckWindow(values.model), {
    ...FIX_CHECK_CALL,
    effort,
    systemPrompt: systemPromptOf(arm),
  });

export interface CallResult {
  readonly arm: Arm;
  readonly run: number;
  readonly scenario: string;
  readonly thread: string;
  readonly trap: string;
  readonly outdated: boolean;
  readonly accepts: readonly FixVerdict[];
  /** Why the server made no call, when it made none and the run didn't force one. */
  readonly withoutCall: string | null;
  readonly forced: boolean;
  readonly answered: FixVerdict | null;
  readonly kept: FixVerdict | null;
  /** accepted: the line check changed nothing; mended: it dropped lines; rejected: it made an addressed unclear. */
  readonly lineCheck: "accepted" | "mended" | "rejected" | null;
  readonly reason: string | null;
  readonly lines: readonly string[];
  readonly problems: readonly string[];
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly seconds: number | null;
  readonly inputChars: number;
  readonly leftOut: readonly string[];
  readonly usage: {
    readonly input: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
    readonly costUsd: number | null;
  } | null;
  readonly error: string | null;
}

const results: CallResult[] = [];
const startedAt = new Date().toISOString();
const folder = new URL("./results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const file = new URL(`${startedAt.replaceAll(":", "-")}.json`, folder);
const save = () =>
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        startedAt,
        model: values.model,
        claudeCode: status.version,
        effort,
        arms,
        runs,
        scenarios: rounds.map(({ round }) => ({
          name: round.scenario.name,
          what: round.scenario.what,
          sizes: round.sizes,
          inputChars: round.input === null ? null : fixCheckPrefix(round.input).length,
          mechanicalOutChars:
            round.mechanicalOut === null ? null : fixCheckPrefix(round.mechanicalOut).length,
          unfittedChars: fixCheckPrefix(round.unfitted).length,
          leftOut: (round.input?.files ?? []).flatMap((one) =>
            one.leftOut === null ? [] : [`${one.path}: ${one.leftOut}`],
          ),
        })),
        results,
      },
      null,
      2,
    )}\n`,
  );

for (const arm of arms) {
  const checker = checkerFor(arm);
  for (let run = 1; run <= runs; run += 1) {
    for (const { round } of rounds) {
      const leftOut = (round.input?.files ?? []).flatMap((one) =>
        one.leftOut === "too-large" ? [one.path] : [],
      );
      for (const one of round.threads) {
        const base = {
          arm,
          run,
          scenario: round.scenario.name,
          thread: one.spec.id,
          trap: one.spec.trap,
          outdated: one.thread.line === null,
          accepts: one.spec.accepts,
          leftOut,
        };
        const checked = arm === "lines-then" ? one.checkedWithLinesThen : one.checked;
        const product =
          arm === "product" || arm === "hardened" || arm === "lines-then" || arm === "s1";
        const planned =
          arm === "mechanical-out"
            ? round.mechanicalOut
            : arm === "own-file"
              ? one.ownFileInput
              : arm === "push-diff"
                ? round.push.input
                : arm === "push-diff-pr"
                  ? round.pushPrFiles.input
                  : inputOfPlan(one.plan);
        const withoutCall =
          planned !== null
            ? null
            : product && one.plan.kind === "failed"
              ? one.plan.error
              : "The input is too large for the model";
        // A forced call on a thread the product fails sends the round's whole input.
        const input = planned ?? (force && product ? round.unfitted : null);
        if (input === null) {
          results.push({
            ...base,
            withoutCall,
            forced: false,
            answered: null,
            kept: null,
            lineCheck: null,
            reason: null,
            lines: [],
            problems: [],
            right: false,
            falseAddressed: false,
            seconds: null,
            inputChars: 0,
            usage: null,
            error: null,
          });
          console.log(
            `${arm} #${run} ${round.scenario.name}/${one.spec.id}: no call, ${withoutCall}`,
          );
          continue;
        }
        const inputChars =
          fixCheckPrefix(input).length +
          fixCheckMessage(checked).length +
          systemPromptOf(arm).length;
        const started = Date.now();
        const called = await checker.check(input, checked);
        const seconds = (Date.now() - started) / 1000;
        if (!called.ok) {
          results.push({
            ...base,
            withoutCall: null,
            forced: withoutCall !== null,
            answered: null,
            kept: null,
            lineCheck: null,
            reason: null,
            lines: [],
            problems: [],
            right: false,
            falseAddressed: false,
            seconds,
            inputChars,
            usage: null,
            error: called.error.message,
          });
          console.log(
            `${arm} #${run} ${round.scenario.name}/${one.spec.id}: failed, ${called.error.message}`,
          );
          save();
          continue;
        }
        const answer = called.value.answer;
        const kept =
          arm === "push-diff"
            ? checkAnswer(answer, one.thread, round.push.delta, round.push.files)
            : arm === "push-diff-pr"
              ? checkAnswer(answer, one.thread, round.pushPrFiles.delta, round.pushPrFiles.files)
              : checkAnswer(answer, one.thread, round.delta, round.files, round.gone);
        const score = scoreFixCheck(kept.verdict, one.spec.accepts);
        const lineCheck =
          kept.verdict !== answer.verdict
            ? "rejected"
            : kept.problems.length > 0
              ? "mended"
              : "accepted";
        const { usage } = called.value;
        results.push({
          ...base,
          withoutCall: null,
          forced: withoutCall !== null,
          answered: answer.verdict,
          kept: kept.verdict,
          lineCheck,
          reason: kept.reason,
          lines: answer.lines.map(
            (lines) => `${lines.path}:${lines.side}:${lines.startLine}-${lines.line}`,
          ),
          problems: kept.problems,
          ...score,
          seconds,
          inputChars,
          usage: {
            input: usage.inputTokens,
            cacheRead: usage.cacheReadTokens,
            cacheWrite: usage.cacheWriteTokens,
            output: usage.outputTokens,
            costUsd: usage.costUsd,
          },
          error: null,
        });
        console.log(
          `${arm} #${run} ${round.scenario.name}/${one.spec.id}: ${answer.verdict} → ${kept.verdict} ` +
            `(${score.right ? "right" : "wrong"}${score.falseAddressed ? ", FALSE ADDRESSED" : ""}), ` +
            `${seconds.toFixed(1)} s, ${usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens} tokens in ` +
            `(${usage.cacheReadTokens} read, ${usage.cacheWriteTokens} written), ${usage.outputTokens} out, ` +
            `$${(usage.costUsd ?? 0).toFixed(3)} — ${kept.reason}`,
        );
        save();
      }
    }
  }
}
save();
const spent = results.reduce((sum, one) => sum + (one.usage?.costUsd ?? 0), 0);
console.log(`\nSpent $${spent.toFixed(2)} at API prices. Wrote ${file.pathname}`);
