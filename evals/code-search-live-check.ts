// The live check of code search: node evals/code-search-live-check.ts [--runs <n>]
// The ask spike's rename of payment's `authorised`, as a fixture PR on the fake host, through the
// real pipeline on the signed-in Claude Code with Sonnet 5.5, once with the code-search flag on and
// the reviewer's own delphi-code index, and once with it off. Prints each run's findings, what its
// findings pass searched as Run details lists it, and its time and tokens; writes the analyses to
// evals/results/code-search-live/. Runs on the Claude plan; delphi-code is only asked `list` and
// `search`.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createDelphiCodeSearch, findDelphiCode } from "../src/adapters/delphi/index.ts";
import { createClaudeCodeAnalysisModel, createRunClaude } from "../src/adapters/model/index.ts";
import { createTreeSitterCodeParser } from "../src/adapters/treesitter/index.ts";
import type { Analysis } from "../src/domain/review/index.ts";
import { analyzeCase, quietLogger } from "./harness.ts";
import { outsideFiles, pullRequestFixture } from "./spikes/delphi-ask-in-answer/fixture.ts";

const { values } = parseArgs({ options: { runs: { type: "string", default: "1" } } });
const runs = Number(values.runs);

const parser = await createTreeSitterCodeParser({
  grammarsDir: fileURLToPath(new URL("../src/adapters/treesitter/grammars", import.meta.url)),
});
const search = createDelphiCodeSearch({
  command: findDelphiCode(homedir(), process.env.PATH) ?? "delphi-code",
  env: process.env,
  logger: quietLogger(),
});
const fixture = pullRequestFixture("rename");
const out = fileURLToPath(new URL("./results/code-search-live/", import.meta.url));
mkdirSync(out, { recursive: true });

const sum = (analysis: Analysis, pick: (usage: Analysis["usage"][number]) => number) =>
  analysis.usage.reduce((total, usage) => total + pick(usage), 0);

const seconds = (ms: number | undefined) => `${((ms ?? 0) / 1000).toFixed(1)} s`;

const show = (label: string, analysis: Analysis, took: number) => {
  console.log(`\n## ${label}: ${took.toFixed(1)} s`);
  console.log(`codeSearch: ${JSON.stringify(analysis.codeSearch)}`);
  for (const finding of analysis.findings) {
    console.log(`- [${finding.severity} ${finding.type}] ${finding.title}`);
    console.log(`  ${finding.explanation}`);
  }
  for (const call of analysis.modelCalls) {
    console.log(`${call.pass} #${call.attempt}: ${call.outcome}, ${seconds(call.durationMs)}`);
    for (const one of call.searches ?? []) {
      const failed = one.error === null ? "" : `: ${one.error}`;
      console.log(`  Searched “${one.query}”, ${one.durationMs} ms${failed}`);
      for (const hit of one.hits) {
        const cut = hit.cut ? " (cut)" : "";
        console.log(`    ${hit.repository}/${hit.path}:${hit.fromLine}–${hit.toLine}${cut}`);
      }
    }
  }
  for (const usage of analysis.usage) {
    const fresh = usage.inputTokens + usage.cacheWriteTokens;
    const cost = (usage.costUsd ?? 0).toFixed(4);
    console.log(
      `  ${usage.pass}: in ${fresh}, cache read ${usage.cacheReadTokens}, out ${usage.outputTokens}, $${cost}, ${seconds(usage.durationMs)}`,
    );
  }
  const fresh = sum(analysis, (usage) => usage.inputTokens + usage.cacheWriteTokens);
  const cached = sum(analysis, (usage) => usage.cacheReadTokens);
  const output = sum(analysis, (usage) => usage.outputTokens);
  const cost = sum(analysis, (usage) => usage.costUsd ?? 0).toFixed(4);
  console.log(`  total: in ${fresh}, cache read ${cached}, out ${output}, $${cost} at API prices`);
};

for (let run = 1; run <= runs; run += 1) {
  for (const on of [true, false]) {
    const label = `flag ${on ? "on" : "off"}, run ${run}`;
    const started = performance.now();
    const result = await analyzeCase(fixture, {
      model: createClaudeCodeAnalysisModel({
        run: createRunClaude(),
        billing: "plan",
        model: "claude-sonnet-5-5",
        logger: quietLogger(),
      }),
      parser,
      logger: quietLogger(),
      timeoutMs: 10 * 60 * 1000,
      checkoutFiles: outsideFiles(fixture),
      ...(on ? { codeSearch: search } : {}),
    });
    const took = (performance.now() - started) / 1000;
    if (!result.ok) {
      console.log(`\n## ${label}: failed: ${result.error}`);
      continue;
    }
    show(label, result.value.analysis, took);
    writeFileSync(
      `${out}${on ? "on" : "off"}-${run}.json`,
      `${JSON.stringify({ seconds: took, analysis: result.value.analysis }, null, 2)}\n`,
    );
  }
}
search.stop();
