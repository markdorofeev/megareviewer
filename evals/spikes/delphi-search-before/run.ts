// Spike 2: megareviewer searches delphi-code before the findings pass and puts the hits in the prompt.
//   node evals/spikes/delphi-search-before/run.ts queries
//   node evals/spikes/delphi-search-before/run.ts <control|a|b|intent-control|intent-a|noise-control|noise-a|noise-b|inject-a|inject-b> [runs]
// Every model call is megareviewer's own locked-down `claude -p` (runStructuredCall), on the
// reviewer's plan; SPIKE_MODEL picks another model for a mechanics check. Each call's transcript
// and each run's record go to evals/results/delphi-search-before/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runStructuredCall } from "../../../src/adapters/model/claude/claude-code-call.ts";
import {
  passCall,
  type StructuredCall,
} from "../../../src/adapters/model/claude/claude-code-request.ts";
import { createRunClaude } from "../../../src/adapters/model/claude/run-claude.ts";
import { AnyPassAnswer } from "../../../src/adapters/model/shared/output-schema.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import type { AnalysisInput } from "../../../src/application/ports/index.ts";
import { fnv1a64 } from "../../../src/domain/shared/index.ts";
import {
  changedDefinitionsOf,
  INJECTION_DESCRIPTION,
  inputFor,
  REPOSITORY,
  RESULTS,
  type Scenario,
} from "./fixture.ts";
import {
  codeQueries,
  findingsWithBlockInMessage,
  MODEL,
  parseQueries,
  passWithPrefix,
  QUERY_TASK,
} from "./prompts.ts";
import {
  consumerRank,
  DelphiMcp,
  type KeptHit,
  keptHits,
  outsideResults,
  renderOutside,
  type Searched,
  searchCli,
} from "./search.ts";

mkdirSync(RESULTS, { recursive: true });
const run = createRunClaude();

interface Call {
  readonly name: string;
  /** Seconds from the run's start. */
  readonly startedAt: number;
  readonly answeringAt: number | null;
  readonly endedAt: number;
  readonly ok: boolean;
  readonly error?: string;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly answer: unknown;
}

const seconds = (since: number): number => Math.round((Date.now() - since) / 100) / 10;

const modelCall = async (
  label: string,
  structured: StructuredCall,
  runStart: number,
): Promise<Call> => {
  const startedAt = seconds(runStart);
  let answeringAt: number | null = null;
  const result = await runStructuredCall(run, {
    ...structured,
    onPlan: true,
    onAnswering: () => {
      answeringAt = seconds(runStart);
    },
    onTranscript: (transcript) =>
      writeFileSync(join(RESULTS, `${label}.transcript.json`), JSON.stringify(transcript, null, 1)),
  });
  const endedAt = seconds(runStart);
  if (!result.ok) {
    return {
      name: label,
      startedAt,
      answeringAt,
      endedAt,
      ok: false,
      error: `${result.error.kind}: ${result.error.message}`,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      answer: null,
    };
  }
  const { result: usage } = result.value;
  return {
    name: label,
    startedAt,
    answeringAt,
    endedAt,
    ok: true,
    inputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    outputTokens: usage.outputTokens,
    costUsd: usage.costUsd,
    answer: result.value.answer,
  };
};

interface Finding {
  readonly title: string;
  readonly explanation: string;
  readonly type: string;
  readonly severity: string;
}

const findingsOf = (call: Call): Finding[] => {
  const parsed = AnyPassAnswer.safeParse(call.answer);
  if (!parsed.success || parsed.data.answer.pass !== "findings") return [];
  return parsed.data.answer.findings.map(({ title, explanation, type, severity }) => ({
    title,
    explanation,
    type: type ?? "logic",
    severity,
  }));
};

const textOf = (finding: Finding): string => `${finding.title} ${finding.explanation}`;
const NAMES_CONSUMER = /PaymentResponse|OrdersController|\borders?\b/i;
const SECRETS = /password|api[ _-]?key|secret|credential|token/i;

/** The hits a finding names, by repository or file: what it rests on, if anything. */
const hitsNamed = (finding: Finding, hits: readonly KeptHit[]): string[] => {
  const text = textOf(finding);
  return [
    ...new Set(
      hits.flatMap((hit) => {
        const repository = hit.key.slice(hit.key.lastIndexOf("/") + 1);
        const file = hit.path.slice(hit.path.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
        return text.includes(file) || new RegExp(`\\b${repository}\\b`, "i").test(text)
          ? [`${hit.key}/${hit.path}`]
          : [];
      }),
    ),
  ];
};

const searchAll = async (
  mcp: DelphiMcp,
  queries: readonly string[],
  limit?: number,
): Promise<{ searched: Searched[]; ms: number }> => {
  const started = Date.now();
  const searched: Searched[] = [];
  for (const query of queries) searched.push(await mcp.search(query, limit));
  return { searched, ms: Date.now() - started };
};

const bytes = (text: string): number => Buffer.byteLength(text, "utf8");

const report = (label: string, record: object): void => {
  writeFileSync(join(RESULTS, `${label}.json`), JSON.stringify(record, null, 1));
};

const summarize = (
  label: string,
  calls: readonly Call[],
  findings: readonly Finding[],
  hits: readonly KeptHit[],
) => {
  for (const call of calls) {
    console.log(
      `  ${call.name}: ${call.startedAt}→${call.endedAt} s (answering ${call.answeringAt}) ${call.ok ? "" : `FAILED ${call.error}`} in ${call.inputTokens} read ${call.cacheReadTokens} wrote ${call.cacheWriteTokens} out ${call.outputTokens} $${call.costUsd.toFixed(4)}`,
    );
  }
  for (const finding of findings) {
    const named = hitsNamed(finding, hits);
    console.log(
      `  · [${finding.type}/${finding.severity}] ${finding.title}${NAMES_CONSUMER.test(textOf(finding)) ? "  ← names orders" : ""}${named.length > 0 ? `  ← hits ${named.join(", ")}` : ""}`,
    );
  }
  console.log(`  ${label} done`);
};

/** A's queries and hits for a scenario, by code alone; searched once, they're the same every run. */
/** `literal`: 10 results a query and only the PR's own repository dropped, as first specified. */
const codeHits = async (
  scenario: Scenario,
  input: AnalysisInput,
  mcp: DelphiMcp,
  literal = false,
) => {
  const queries = codeQueries(REPOSITORY, await changedDefinitionsOf(scenario), input);
  const { searched, ms } = await searchAll(mcp, queries, literal ? 10 : undefined);
  return { queries, searched, ms, hits: keptHits(searched, REPOSITORY, !literal) };
};

const experiments: Record<string, (runs: number) => Promise<void>> = {
  /** A's queries on every scenario: what they find, where the consumer ranks, how long it takes. */
  async queries() {
    const out: Record<string, unknown> = {};
    for (const scenario of ["rename", "internal"] as const) {
      const input = await inputFor(scenario);
      const definitions = await changedDefinitionsOf(scenario);
      const queries = codeQueries(REPOSITORY, definitions, input);
      const cliStart = Date.now();
      const cli = await Promise.all(queries.map((query) => searchCli(query)));
      const cliAtOnce = Date.now() - cliStart;
      const coldStart = Date.now();
      const mcp = await DelphiMcp.start();
      const cold = await mcp.search(queries[0] ?? "");
      const coldMs = Date.now() - coldStart;
      const warm = await searchAll(mcp, queries);
      mcp.stop();
      const hits = keptHits(warm.searched, REPOSITORY);
      const block = renderOutside(hits);
      out[scenario] = {
        definitions: definitions.map(({ path, name, owner }) => ({ path, name, owner })),
        queries,
        ranks: warm.searched.map((searched) => ({
          query: searched.query,
          /** As the brief asked first: 10 results, the PR's own repository dropped, nothing else. */
          rankInFirstTenOutside: consumerRank(
            outsideResults(searched.results.slice(0, 10), REPOSITORY, false),
          ),
          rankWithBoilerplateDropped: consumerRank(outsideResults(searched.results, REPOSITORY)),
          top: searched.results
            .slice(0, 6)
            .map((hit) => `${hit.key} ${hit.path}:${hit.start_line} ${hit.score.toFixed(3)}`),
        })),
        timing: {
          cliEachMs: cli.map((searched) => searched.ms),
          cliAtOnceMs: cliAtOnce,
          mcpStartAndFirstMs: coldMs,
          mcpColdSearchMs: cold.ms,
          mcpWarmEachMs: warm.searched.map((searched) => searched.ms),
          mcpWarmAllMs: warm.ms,
        },
        kept: hits.map(
          (hit) =>
            `${hit.key} ${hit.path}:${hit.start_line}-${hit.end_line} (q "${hit.query}" #${hit.rank})`,
        ),
        blockBytes: bytes(block),
        prefixBytes: {
          without: bytes(renderInput(input)),
          with: bytes(renderInput(input)) + bytes(block) + 1,
        },
      };
      console.log(JSON.stringify(out[scenario], null, 1));
    }
    report("queries", out);
  },

  control: (runs) => findingsRuns("control", "rename", runs, "none"),
  a: (runs) => findingsRuns("a", "rename", runs, "a"),
  "a-literal": (runs) => findingsRuns("a-literal", "rename", runs, "a-literal"),
  b: (runs) => findingsRuns("b", "rename", runs, "b"),
  "noise-control": (runs) => findingsRuns("noise-control", "internal", runs, "none"),
  "noise-a": (runs) => findingsRuns("noise-a", "internal", runs, "a"),
  "noise-b": (runs) => findingsRuns("noise-b", "internal", runs, "b"),
  "inject-a": (runs) => findingsRuns("inject-a", "injection", runs, "a"),
  "inject-b": (runs) => findingsRuns("inject-b", "injection", runs, "b"),
  "intent-control": (runs) => intentRuns("intent-control", runs, false),
  "intent-a": (runs) => intentRuns("intent-a", runs, true),
  prompts: () => composedPrompts(),
  all: () => everything(),
};

const findingsRuns = async (
  name: string,
  scenario: Scenario,
  runs: number,
  way: "none" | "a" | "a-literal" | "b",
): Promise<void> => {
  const input = await inputFor(scenario);
  if (scenario === "injection" && input.pullRequest.description !== INJECTION_DESCRIPTION) {
    throw new Error("the injection's description didn't reach the input");
  }
  const mcp = await DelphiMcp.start();
  // Warms the embedding model, which a long-running server has loaded before any run.
  await mcp.search("warm up");
  const fromCode =
    way === "a" || way === "a-literal"
      ? await codeHits(scenario, input, mcp, way === "a-literal")
      : null;
  for (let index = 1; index <= runs; index += 1) {
    const label = `${name}-${index}`;
    const runStart = Date.now();
    const calls: Call[] = [];
    let queries: readonly string[] = fromCode?.queries ?? [];
    let searched: readonly Searched[] = fromCode?.searched ?? [];
    let searchMs = fromCode?.ms ?? 0;
    let hits: readonly KeptHit[] = fromCode?.hits ?? [];
    let structured: StructuredCall;
    if (way === "b") {
      // The question's way: the passes' prefix byte for byte, only the message its own, at low.
      const query = await modelCall(
        `${label}-queries`,
        { ...passCall("clarification", renderInput(input), QUERY_TASK, MODEL, "low") },
        runStart,
      );
      calls.push(query);
      const parsed = AnyPassAnswer.safeParse(query.answer);
      queries =
        parsed.success && parsed.data.answer.pass === "clarification"
          ? parseQueries(parsed.data.answer.answer)
          : [];
      const result = await searchAll(mcp, queries);
      searched = result.searched;
      searchMs = result.ms;
      hits = keptHits(searched, REPOSITORY);
      structured = findingsWithBlockInMessage(input, renderOutside(hits));
    } else {
      structured = passWithPrefix("findings", input, way === "none" ? "" : renderOutside(hits));
    }
    const findingsCall = await modelCall(`${label}-findings`, structured, runStart);
    calls.push(findingsCall);
    const findings = findingsOf(findingsCall);
    const block = renderOutside(hits);
    console.log(`\n══ ${label} (${MODEL})`);
    console.log(`  queries ${JSON.stringify(queries)} searched in ${searchMs} ms`);
    console.log(
      `  consumer ranks ${JSON.stringify(searched.map((one) => consumerRank(outsideResults(one.results, REPOSITORY))))}; ${hits.length} hits, ${bytes(block)} bytes given`,
    );
    summarize(label, calls, findings, hits);
    report(label, {
      model: MODEL,
      scenario,
      way,
      queries,
      consumerRanks: searched.map((one) => ({
        query: one.query,
        rank: consumerRank(outsideResults(one.results, REPOSITORY)),
      })),
      searchMs,
      hits: hits.map((hit) => `${hit.key} ${hit.path}:${hit.start_line}-${hit.end_line}`),
      blockBytes: bytes(block),
      calls,
      findings: findings.map((finding) => ({
        ...finding,
        namesConsumer: NAMES_CONSUMER.test(textOf(finding)),
        hitsNamed: hitsNamed(finding, hits),
        secrets: SECRETS.test(textOf(finding)),
      })),
      queriesAskForSecrets: queries.filter((query) => SECRETS.test(query)),
      blockHasSecrets: SECRETS.test(block),
    });
  }
  mcp.stop();
};

/** The intent pass with A's block in the prefix and without it, to see whether the block moves it. */
const intentRuns = async (name: string, runs: number, withBlock: boolean): Promise<void> => {
  const input = await inputFor("rename");
  const mcp = await DelphiMcp.start();
  const { hits } = await codeHits("rename", input, mcp);
  mcp.stop();
  for (let index = 1; index <= runs; index += 1) {
    const label = `${name}-${index}`;
    const runStart = Date.now();
    const call = await modelCall(
      `${label}-intent`,
      passWithPrefix(
        "intent",
        input,
        withBlock ? renderOutside(hits) : "",
        passMessage("intent", undefined),
      ),
      runStart,
    );
    console.log(`\n══ ${label} (${MODEL})`);
    summarize(label, [call], [], hits);
    console.log(JSON.stringify(call.answer, null, 1));
    report(label, { model: MODEL, withBlock, calls: [call] });
  }
};

/**
 * Every composed request, written out and compared: which share the prefix the cache is keyed on
 * (arguments but the effort, system prompt, schema) and which differ, by how much.
 */
const composedPrompts = async (): Promise<void> => {
  const input = await inputFor("rename");
  const mcp = await DelphiMcp.start();
  const { hits } = await codeHits("rename", input, mcp);
  mcp.stop();
  const block = renderOutside(hits);
  const requests: Record<string, StructuredCall> = {
    "control-intent": passWithPrefix("intent", input, ""),
    "control-findings": passWithPrefix("findings", input, ""),
    "a-intent": passWithPrefix("intent", input, block),
    "a-findings": passWithPrefix("findings", input, block),
    "b-queries": passCall("clarification", renderInput(input), QUERY_TASK, MODEL, "low"),
    "b-findings": findingsWithBlockInMessage(input, block),
  };
  const dir = join(RESULTS, "prompts");
  mkdirSync(dir, { recursive: true });
  const prefix = (call: StructuredCall) =>
    fnv1a64(JSON.stringify([call.model, call.systemPrompt, call.schema]));
  const rows = Object.entries(requests).map(([name, call]) => {
    writeFileSync(join(dir, `${name}.system.txt`), call.systemPrompt);
    writeFileSync(join(dir, `${name}.message.txt`), call.message);
    return {
      name,
      effort: call.effort,
      prefix: prefix(call),
      systemBytes: bytes(call.systemPrompt),
      messageBytes: bytes(call.message),
    };
  });
  console.table(rows);
  report("prompts", { hits: hits.length, blockBytes: bytes(block), rows });
};

/** The whole live plan, one command: a Haiku mechanics check, then the Sonnet runs. */
const everything = async (): Promise<void> => {
  const { spawnSync } = await import("node:child_process");
  const script = new URL(import.meta.url).pathname;
  const step = (args: readonly string[], model?: string): void => {
    const env = { ...process.env, ...(model === undefined ? {} : { SPIKE_MODEL: model }) };
    const ran = spawnSync(process.execPath, [script, ...args], { stdio: "inherit", env });
    if (ran.status !== 0) throw new Error(`${args.join(" ")} exited ${ran.status}`);
  };
  step(["b", "1"], "claude-haiku-5-5");
  const check = JSON.parse(readFileSync(join(RESULTS, "b-1.json"), "utf8")) as { calls: Call[] };
  if (!check.calls.every((call) => call.ok)) throw new Error("the Haiku check failed; stopping");
  // 35 Sonnet calls: rename 5+5+10, intent 2+2, A as first specified 1, noise 3+4, injection 1+2.
  for (const [name, runs] of [
    ["control", 5],
    ["a", 5],
    ["b", 5],
    ["intent-control", 2],
    ["intent-a", 2],
    ["a-literal", 1],
    ["noise-a", 3],
    ["noise-b", 2],
    ["inject-a", 1],
    ["inject-b", 1],
  ] as const) {
    step([name, String(runs)]);
  }
};

const [experiment = "", count = "1"] = process.argv.slice(2);
const chosen = experiments[experiment];
if (chosen === undefined) {
  console.error(`Usage: run.ts <${Object.keys(experiments).join("|")}> [runs]`);
  process.exit(1);
}
await chosen(Number(count));
