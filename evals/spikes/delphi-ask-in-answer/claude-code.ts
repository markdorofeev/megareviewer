// The spike on Claude Code: the findings pass asks for searches in its answer, and is run again,
// a new `claude -p` each round, with the hits after the cached PR.
// node evals/spikes/delphi-ask-in-answer/claude-code.ts <arm> [runs] [variant] [model] [first]
// `first` stops each run after its first round: whether it asks, for one call a run.
// Spends the reviewer's plan. Each call's stream goes to evals/results/delphi-ask-in-answer/, and
// each arm's record to <arm>-<variant>-<model>.json there.
import { mkdirSync, writeFileSync } from "node:fs";
import { runStructuredCall } from "../../../src/adapters/model/claude/claude-code-call.ts";
import { passCall } from "../../../src/adapters/model/claude/claude-code-request.ts";
import { createRunClaude, type RunClaude } from "../../../src/adapters/model/claude/run-claude.ts";
import type { Effort } from "../../../src/adapters/model/shared/effort.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { analysisInput, REPOSITORY, type VariantName } from "./fixture.ts";
import {
  afterSearch,
  CONSUMERS,
  OFFER,
  parseAnswer,
  runSearches,
  SEARCH_ROUNDS,
  type Searched,
  searchBlock,
  searchingSchema,
  WHICH_SEARCHES,
} from "./search.ts";

const OUT = new URL("../../results/delphi-ask-in-answer/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const MODELS: Record<string, string> = {
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
};

/** control: today's pass. offer: the variant and the line that offers it. consumers: and the line
 * that asks for consumers. cheap: a low-effort round that only picks the searches, then high. */
type Arm = "control" | "offer" | "consumers" | "cheap";

export interface CallRecord {
  readonly round: number;
  readonly effort: Effort;
  readonly startedMs: number;
  readonly ms: number;
  readonly firstEventMs: number | null;
  readonly outcome: "search" | "answer" | "invalid" | "error";
  readonly queries?: readonly string[];
  readonly findings?: readonly {
    title: string;
    explanation: string;
    type: string;
    severity: string;
    file: string;
  }[];
  readonly error?: string;
  readonly messageBytes: number;
  readonly usage: {
    readonly input: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
    readonly costUsd: number;
  } | null;
  /** Each request's own input, as the stream's assistant events give it. */
  readonly requests: readonly string[];
  readonly turns: number | null;
  readonly refusals: readonly string[];
  readonly stream: string;
}

export interface RunRecord {
  readonly arm: Arm;
  readonly variant: VariantName;
  readonly model: string;
  readonly run: number;
  readonly calls: readonly CallRecord[];
  readonly searches: readonly (readonly Searched[])[];
  readonly hitsGiven: number;
  readonly bytesGiven: number;
  readonly searchMs: number;
  readonly totalMs: number;
  /** The run ended with an answer: findings. */
  readonly answered: boolean;
  readonly namesConsumer: boolean;
}

const CONSUMER = /\borders\b|OrdersController|PaymentResponse/i;

const requestsOf = (lines: readonly string[]): string[] => {
  const byId = new Map<string, string>();
  for (const line of lines) {
    if (!line.startsWith('{"type":"assistant"')) continue;
    const event = JSON.parse(line) as {
      message?: { id?: string; usage?: Record<string, number> };
    };
    const { id, usage } = event.message ?? {};
    if (id === undefined || usage === undefined) continue;
    byId.set(
      id,
      `in=${usage.input_tokens} cache_write=${usage.cache_creation_input_tokens} cache_read=${usage.cache_read_input_tokens}`,
    );
  }
  return [...byId.values()];
};

const base = createRunClaude({ timeoutMs: 15 * 60 * 1000 });

const call = async (
  name: string,
  rendered: string,
  message: string,
  model: string,
  effort: Effort,
  searching: boolean,
  round: number,
  t0: number,
  onAnswering?: () => void,
): Promise<CallRecord> => {
  let lines: readonly string[] = [];
  const run: RunClaude = async (args, options) => {
    const ran = await base(args, options);
    lines = ran.lines;
    return ran;
  };
  const request = passCall("findings", rendered, message, model, effort);
  const startedMs = Date.now() - t0;
  const started = Date.now();
  let firstEventMs: number | null = null;
  const result = await runStructuredCall(run, {
    ...request,
    ...(searching ? { schema: searchingSchema } : {}),
    onPlan: true,
    takes: (answer) => parseAnswer(answer).kind !== "invalid",
    onAnswering() {
      firstEventMs = Date.now() - started;
      onAnswering?.();
    },
  });
  const ms = Date.now() - started;
  const stream = `${name}.jsonl`;
  writeFileSync(`${OUT}${stream}`, `${lines.join("\n")}\n`);
  const common = {
    round,
    effort,
    startedMs,
    ms,
    firstEventMs,
    messageBytes: Buffer.byteLength(message),
    requests: requestsOf(lines),
    stream,
  };
  if (!result.ok) {
    return {
      ...common,
      outcome: "error",
      error: `${result.error.kind}: ${result.error.message}`,
      usage: null,
      turns: result.error.session?.turns ?? null,
      refusals: result.error.session?.refusals ?? [],
    };
  }
  const { result: res, session } = result.value;
  const usage = {
    input: res.inputTokens,
    cacheRead: res.cacheReadTokens,
    cacheWrite: res.cacheWriteTokens,
    output: res.outputTokens,
    costUsd: res.costUsd,
  };
  const parsed = parseAnswer(result.value.answer);
  const rest = { ...common, usage, turns: session.turns, refusals: session.refusals };
  if (parsed.kind === "search") return { ...rest, outcome: "search", queries: parsed.queries };
  if (parsed.kind === "invalid") return { ...rest, outcome: "invalid", error: parsed.error };
  if (parsed.answer.pass !== "findings") {
    return { ...rest, outcome: "invalid", error: `answered pass ${parsed.answer.pass}` };
  }
  return {
    ...rest,
    outcome: "answer",
    findings: parsed.answer.findings.map((finding) => ({
      title: finding.title,
      explanation: finding.explanation,
      type: finding.type,
      severity: finding.severity,
      file: finding.lines.hunkId,
    })),
  };
};

const findingsTask = passMessage("findings", undefined);

/** The first round's message and effort, and what later rounds are built from. */
const firstRound = (arm: Arm): { message: string; effort: Effort; offer: string } => {
  switch (arm) {
    case "control":
      return { message: findingsTask, effort: "high", offer: "" };
    case "offer":
      return { message: `${findingsTask}\n\n${OFFER}`, effort: "high", offer: OFFER };
    case "consumers":
      return {
        message: `${findingsTask}\n\n${OFFER}\n${CONSUMERS}`,
        effort: "high",
        offer: `${OFFER}\n${CONSUMERS}`,
      };
    case "cheap":
      return { message: WHICH_SEARCHES, effort: "low", offer: "" };
  }
};

const oneRun = async (
  arm: Arm,
  variant: VariantName,
  model: string,
  rendered: string,
  index: number,
  rounds: number,
  onAnswering?: () => void,
): Promise<RunRecord> => {
  const t0 = Date.now();
  const first = firstRound(arm);
  const name = (round: number) => `${arm}-${variant}-${model.split("-")[1]}-${index}-r${round}`;
  const calls: CallRecord[] = [];
  const searches: Searched[][] = [];
  let searchMs = 0;
  let message = first.message;
  let effort = first.effort;
  for (let round = 1; round <= rounds; round++) {
    const record = await call(
      name(round),
      rendered,
      message,
      model,
      effort,
      arm !== "control",
      round,
      t0,
      round === 1 ? onAnswering : undefined,
    );
    calls.push(record);
    console.log(
      `${name(round)} ${record.outcome} ${(record.ms / 1000).toFixed(1)} s ${JSON.stringify(record.usage)} ${record.queries ? JSON.stringify(record.queries) : ""}${record.error ?? ""}`,
    );
    if (record.outcome !== "search") break;
    if (round === rounds) break;
    const queries = record.queries ?? [];
    if (queries.length > 0) {
      const started = Date.now();
      searches.push(await runSearches(queries, REPOSITORY));
      searchMs += Date.now() - started;
    }
    const all = searches.flat();
    // The cheap shape's first round only picks: the task comes in the second.
    const task = arm === "cheap" ? findingsTask : `${findingsTask}\n\n${first.offer}`;
    message = all.length === 0 ? task : `${task}\n\n${searchBlock(all)}\n\n${afterSearch(round)}`;
    effort = "high";
  }
  const given = searches.flat().flatMap((searched) => searched.kept);
  const last = calls.at(-1);
  const answered = last?.outcome === "answer";
  return {
    arm,
    variant,
    model,
    run: index,
    calls,
    searches,
    hitsGiven: given.length,
    bytesGiven: searches.length === 0 ? 0 : Buffer.byteLength(searchBlock(searches.flat())),
    searchMs,
    totalMs: Date.now() - t0,
    answered,
    namesConsumer:
      answered &&
      (last?.findings ?? []).some((finding) =>
        CONSUMER.test(`${finding.title} ${finding.explanation}`),
      ),
  };
};

/**
 * The first run starts alone and the others once its response has started, so it alone writes the
 * PR to the cache, as a run's intent pass does before the findings start.
 */
export const runArm = async (
  arm: Arm,
  runs: number,
  variant: VariantName,
  model: string,
  rounds = SEARCH_ROUNDS + 1,
): Promise<RunRecord[]> => {
  const rendered = renderInput(await analysisInput(variant));
  let release: () => void = () => {};
  const answering = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = oneRun(arm, variant, model, rendered, 1, rounds, () => release());
  // A first call that fails before answering still lets the others go.
  void first.then(() => release());
  await answering;
  const rest = Array.from({ length: runs - 1 }, (_, i) =>
    oneRun(arm, variant, model, rendered, i + 2, rounds),
  );
  const records = await Promise.all([first, ...rest]);
  const file = `${OUT}${arm}-${variant}-${model.split("-")[1]}${rounds === 1 ? "-first" : ""}.json`;
  writeFileSync(file, `${JSON.stringify(records, null, 2)}\n`);
  console.log(`wrote ${file}`);
  return records;
};

if (import.meta.main) {
  const [arm, runs, variant, model, first] = process.argv.slice(2);
  await runArm(
    (arm ?? "consumers") as Arm,
    Number(runs ?? 1),
    (variant ?? "rename") as VariantName,
    MODELS[model ?? "sonnet"] ?? model ?? "claude-sonnet-5-5",
    first === "first" ? 1 : SEARCH_ROUNDS + 1,
  );
}
