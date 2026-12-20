// The fix check at scale: node evals/fix-check-big/scale/run.ts --repo <clone> --size <name> [--model <id>] [--effort <e>] [--max-tokens <n>] [--runs <n>] [--yes]
// Each run is one round as the server makes it: the shared input through `fitFixCheckInput`,
// a thread whose file is left out failed without a call, the first call alone and the others once
// it's answering, at most MAX_CHECKS_AT_ONCE at a time, each answer through `checkAnswer`. Without
// --yes it prints the estimate and stops; with it, it refuses to pass the spend limit, counting
// every result file already written. Results go to evals/fix-check-big/scale/results/.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  claudeCodeFixCheckWindow,
  claudeCodeStatus,
  createClaudeCodeOneCall,
  createRunClaude,
  FIX_CHECK_CALL,
  fixCheckerOn,
  fixCheckFits,
  fixCheckTokens,
  type RunClaude,
} from "../../../src/adapters/model/index.ts";
import { FIX_CHECK_EFFORT } from "../../../src/adapters/model/shared/fix-check-call.ts";
import {
  FIX_CHECK_SYSTEM_PROMPT,
  fixCheckMessage,
  fixCheckPrefix,
} from "../../../src/adapters/model/shared/prompts/fix-check.ts";
import type { CheckedThread, FixCheckInput } from "../../../src/application/ports/index.ts";
import { MAX_CHECKS_AT_ONCE } from "../../../src/application/use-cases/fix-checks.ts";
import { checkAnswer, Effort, type FixVerdict } from "../../../src/domain/review/index.ts";
import { scoreFixCheck } from "../../fix-check-score.ts";
import { quietLogger } from "../../harness.ts";
import { type PreparedThread, prepareRound } from "./prepare.ts";
import { SIZE_HEADS } from "./sizes.ts";

const { values } = parseArgs({
  options: {
    repo: { type: "string" },
    size: { type: "string" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    "max-tokens": { type: "string" },
    runs: { type: "string", default: "2" },
    /** Only the threads whose ids start with these, as T10 at 10k, where each has its own input. */
    only: { type: "string", multiple: true },
    limit: { type: "string", default: "25" },
    yes: { type: "boolean", default: false },
  },
});
const repo = values.repo;
const size = values.size;
if (repo === undefined || size === undefined) throw new Error("--repo and --size are needed");
const head = SIZE_HEADS[size];
if (head === undefined) throw new Error(`No size ${size}: ${Object.keys(SIZE_HEADS).join(", ")}`);
const effort = Effort.parse(values.effort);
const model = values.model;
const window = claudeCodeFixCheckWindow(model);
/** The model's input limit, or one raised to measure past it, as the 10k round was. */
const budget =
  values["max-tokens"] === undefined ? window.maxInputTokens : Number(values["max-tokens"]);
const sized = {
  fits: (input: FixCheckInput, thread: CheckedThread, atMost?: number) =>
    fixCheckFits(
      { ...window, maxInputTokens: budget },
      fixCheckTokens(window, input, thread),
      atMost,
    ),
};
const runs = Number(values.runs);

const RESULTS = new URL("./results/", import.meta.url);
mkdirSync(RESULTS, { recursive: true });

/**
 * US dollars per million tokens for the estimate only; the results keep Claude Code's own cost.
 * Claude Code writes the cache for an hour, at twice the input price; Haiku's are its long-prompt
 * rates, since every prompt here passes 100k tokens.
 */
const RATES: Record<string, { write: number; read: number; output: number }> = {
  "claude-haiku-5-5": { write: 1, read: 0.05, output: 2.5 },
  "claude-sonnet-5-5": { write: 4, read: 0.1, output: 10 },
  "claude-opus-5-5": { write: 8, read: 0.2, output: 20 },
};
/** Chars per token of this input, measured on the first runs: 1.8, not the budget's 3.4. */
const CHARS_PER_TOKEN = 1.8;
const OUTPUT_TOKENS: Record<Effort, number> = { low: 400, medium: 1500, high: 4000 };

const prepared = prepareRound(repo, head, sized);
const round = {
  ...prepared,
  threads: prepared.threads.filter(
    (one) => values.only === undefined || values.only.some((id) => one.spec.id.startsWith(id)),
  ),
};
const charsOf = (input: FixCheckInput) =>
  fixCheckPrefix(input).length + FIX_CHECK_SYSTEM_PROMPT.length;
const prompt = charsOf(round.whole);
const tokens = prompt / CHARS_PER_TOKEN;
const rates = RATES[model];
if (rates === undefined) throw new Error(`No rates for ${model}`);
const shared = round.threads.filter((one) => one.plan.kind === "shared");
const own = round.threads.flatMap((one) => (one.plan.kind === "own" ? [one.plan.input] : []));
const calls = shared.length + own.length;
// Each run's own inputs are written again only when the hour's cache is gone, but count each run.
const estimate =
  runs *
  (((shared.length === 0 ? 0 : tokens * (rates.write + (shared.length - 1) * rates.read)) +
    own.reduce((sum, input) => sum + (charsOf(input) / CHARS_PER_TOKEN) * rates.write, 0) +
    calls * OUTPUT_TOKENS[effort] * rates.output) /
    1e6);

const spent = readdirSync(RESULTS)
  .filter((name) => name.endsWith(".json"))
  .reduce((sum, name) => {
    const kept = JSON.parse(readFileSync(new URL(name, RESULTS), "utf8")) as {
      calls: { costUsd: number | null }[];
    };
    return sum + kept.calls.reduce((one, call) => one + (call.costUsd ?? 0), 0);
  }, 0);

const leftOut = round.threads.flatMap((one) =>
  one.plan.kind === "failed"
    ? [`${one.spec.id}: no call, ${one.plan.error}`]
    : one.plan.kind === "own"
      ? [
          `${one.spec.id}: its own input, ${charsOf(one.plan.input)} chars, the changes on ${one.plan.input.leftOutChanges?.length ?? 0} files left out`,
        ]
      : [],
);
console.log(
  `${size} (${head.slice(0, 8)}, ${round.changedLines} changed lines since the review), ${round.threads.length} threads x ${runs}, ` +
    `${model} at ${effort}, limit ${budget} tokens: shared prompt ${prompt} chars, ~${Math.round(tokens)} tokens, ` +
    `${shared.length} threads on it${leftOut.length === 0 ? "" : `; ${leftOut.join("; ")}`}.\n` +
    `Estimate $${estimate.toFixed(2)} at API prices; spent so far $${spent.toFixed(2)} of $${values.limit}.`,
);
if (spent + estimate > Number(values.limit)) {
  console.error("That would pass the spend limit. Nothing was run.");
  process.exit(1);
}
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

/** When each process's events came, by the order its call started. */
interface Timing {
  readonly spawnedAt: number;
  initAt: number | null;
  firstStreamAt: number | null;
  firstTextAt: number | null;
  resultAt: number | null;
  durationMs: number | null;
  durationApiMs: number | null;
  servedModel: string | null;
}

/** The timing of the call whose process started last: calls start one process each. */
const timings: Timing[] = [];
const run: RunClaude = async (args, options = {}) => {
  const timing: Timing = {
    spawnedAt: Date.now(),
    initAt: null,
    firstStreamAt: null,
    firstTextAt: null,
    resultAt: null,
    durationMs: null,
    durationApiMs: null,
    servedModel: null,
  };
  timings.push(timing);
  return base(args, {
    ...options,
    onLine: (line) => {
      const now = Date.now();
      try {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event.type === "system" && event.subtype === "init") timing.initAt ??= now;
        if (event.type === "stream_event") {
          timing.firstStreamAt ??= now;
          const inner = event.event as { type?: string; delta?: { type?: string } } | undefined;
          if (inner?.type === "content_block_delta" && inner.delta?.type !== "thinking_delta") {
            timing.firstTextAt ??= now;
          }
        }
        if (event.type === "assistant") {
          const message = event.message as { model?: string } | undefined;
          timing.servedModel ??= message?.model ?? null;
        }
        if (event.type === "result") {
          timing.resultAt = now;
          timing.durationMs = typeof event.duration_ms === "number" ? event.duration_ms : null;
          timing.durationApiMs =
            typeof event.duration_api_ms === "number" ? event.duration_api_ms : null;
        }
      } catch {
        // Not every line is JSON; the transport reads them its own way.
      }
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
  { ...FIX_CHECK_CALL, effort },
);

interface CallResult {
  readonly run: number;
  readonly thread: string;
  readonly accepts: readonly FixVerdict[];
  readonly why: string;
  readonly answered: FixVerdict | null;
  readonly kept: FixVerdict | null;
  /** accepted: kept as answered with no problem; mended: lines dropped or the verdict changed. */
  readonly lineCheck: "accepted" | "mended" | null;
  readonly reason: string | null;
  readonly lines: unknown;
  readonly problems: readonly string[];
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly startedAt: number;
  readonly seconds: number;
  /** Spawn to Claude Code's init event, init to the first streamed event, to the result. */
  readonly startupSeconds: number | null;
  readonly toFirstEventSeconds: number | null;
  readonly toFirstTextSeconds: number | null;
  readonly apiSeconds: number | null;
  readonly servedModel: string | null;
  readonly promptChars: number;
  readonly inputTokens: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
  readonly outputTokens: number | null;
  readonly costUsd: number | null;
  readonly error: string | null;
}

/** Runs at most `limit` tasks at once, in the order they're queued: the server's limiter. */
const limiter = (limit: number) => {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await task();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
};

const failedWithout = (
  number: number,
  one: PreparedThread,
  error: string,
  promptChars: number,
): CallResult => ({
  run: number,
  thread: one.spec.id,
  accepts: one.accepts,
  why: one.why,
  answered: null,
  kept: null,
  lineCheck: null,
  reason: null,
  lines: [],
  problems: [],
  right: false,
  falseAddressed: false,
  startedAt: Date.now(),
  seconds: 0,
  startupSeconds: null,
  toFirstEventSeconds: null,
  toFirstTextSeconds: null,
  apiSeconds: null,
  servedModel: null,
  promptChars,
  inputTokens: null,
  cacheRead: null,
  cacheWrite: null,
  outputTokens: null,
  costUsd: null,
  error,
});

const seconds = (from: number | null, to: number | null) =>
  from === null || to === null ? null : (to - from) / 1000;

const roundOf = async (number: number): Promise<{ calls: CallResult[]; wallSeconds: number }> => {
  const started = Date.now();
  const slots = limiter(MAX_CHECKS_AT_ONCE);
  const { promise: cached, resolve: answering } = Promise.withResolvers<void>();
  const firstShared = round.threads.findIndex((one) => one.plan.kind === "shared");
  if (firstShared === -1) answering();
  const calls = await Promise.all(
    round.threads.map(async (one, place): Promise<CallResult> => {
      const { plan } = one;
      if (plan.kind === "failed") return failedWithout(number, one, plan.error, 0);
      const { input } = plan;
      const prefixChars = charsOf(input);
      if (plan.kind === "shared" && place !== firstShared) await cached;
      const result = await slots(async (): Promise<CallResult> => {
        const startedAt = Date.now();
        const timingAt = timings.length;
        const called = await checker.check(input, one.checked, {
          onAnswering: plan.kind === "shared" ? answering : () => {},
        });
        const ended = Date.now();
        const timing = timings[timingAt];
        const promptChars = prefixChars + fixCheckMessage(one.checked).length;
        const common = {
          run: number,
          thread: one.spec.id,
          accepts: one.accepts,
          why: one.why,
          startedAt: startedAt - started,
          seconds: (ended - startedAt) / 1000,
          startupSeconds: seconds(timing?.spawnedAt ?? null, timing?.initAt ?? null),
          toFirstEventSeconds: seconds(timing?.initAt ?? null, timing?.firstStreamAt ?? null),
          toFirstTextSeconds: seconds(timing?.spawnedAt ?? null, timing?.firstTextAt ?? null),
          apiSeconds: timing?.durationApiMs == null ? null : timing.durationApiMs / 1000,
          servedModel: timing?.servedModel ?? null,
          promptChars,
        };
        if (!called.ok) {
          return {
            ...failedWithout(number, one, called.error.message, promptChars),
            ...common,
          };
        }
        const checked = checkAnswer(
          called.value.answer,
          one.thread,
          round.delta,
          round.files,
          round.gone,
        );
        const score = scoreFixCheck(checked.verdict, one.accepts);
        const { usage } = called.value;
        return {
          ...common,
          answered: called.value.answer.verdict,
          kept: checked.verdict,
          lineCheck:
            checked.problems.length === 0 && checked.verdict === called.value.answer.verdict
              ? "accepted"
              : "mended",
          reason: checked.reason,
          lines: checked.lines,
          problems: checked.problems,
          ...score,
          inputTokens: usage.inputTokens,
          cacheRead: usage.cacheReadTokens,
          cacheWrite: usage.cacheWriteTokens,
          outputTokens: usage.outputTokens,
          costUsd: usage.costUsd,
          error: null,
        };
      });
      if (place === firstShared) answering();
      console.log(
        `#${number} ${result.thread}: ${result.answered ?? "—"} → ${result.kept ?? "—"} ` +
          `(${result.error ?? (result.right ? "right" : result.falseAddressed ? "FALSE ADDRESSED" : "wrong")}), ` +
          `${result.seconds.toFixed(1)} s, read ${result.cacheRead ?? "—"} wrote ${result.cacheWrite ?? "—"}, $${(result.costUsd ?? 0).toFixed(3)}`,
      );
      return result;
    }),
  );
  return { calls, wallSeconds: (Date.now() - started) / 1000 };
};

const rounds: { run: number; wallSeconds: number }[] = [];
const all: CallResult[] = [];
for (let number = 1; number <= runs; number += 1) {
  const { calls, wallSeconds } = await roundOf(number);
  rounds.push({ run: number, wallSeconds });
  all.push(...calls);
  console.log(`round ${number}: ${wallSeconds.toFixed(1)} s wall`);
}

const stamp = new Date().toISOString().replaceAll(":", "-");
const file = new URL(`${stamp}-${size}-${model}-${effort}-${budget}.json`, RESULTS);
writeFileSync(
  file,
  JSON.stringify(
    {
      size,
      head,
      changedLines: round.changedLines,
      hunks: round.whole.hunks.length,
      model,
      effort,
      budget,
      claudeCode: status.version,
      leftOut,
      plans: round.threads.map((one) => ({
        thread: one.spec.id,
        kind: one.plan.kind,
        ...(one.plan.kind === "failed"
          ? { error: one.plan.error }
          : {
              promptChars: charsOf(one.plan.input),
              files: one.plan.input.files.map(
                (file) => `${file.path}${file.leftOut === null ? "" : ` (${file.leftOut})`}`,
              ),
              leftOutChanges: one.plan.input.leftOutChanges ?? [],
            }),
      })),
      promptChars: prompt,
      rounds,
      calls: all,
    },
    null,
    2,
  ),
);
const cost = all.reduce((sum, one) => sum + (one.costUsd ?? 0), 0);
const right = all.filter((one) => one.right).length;
console.log(
  `right ${right} / ${all.length}, false addressed ${all.filter((one) => one.falseAddressed).length}, $${cost.toFixed(3)}. Wrote ${file.pathname}`,
);
