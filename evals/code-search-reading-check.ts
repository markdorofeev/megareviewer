// Reading and searching together, on Claude Code:
// node evals/code-search-reading-check.ts [--runs <n>] [--pr megareviewer|rename]
// megareviewer's own commit 5889e2e3, which adds a field to the status the HTTP API answers, as a PR
// on the fake host, with megareviewer's CLAUDE.md on: the files it imports in the prompt, and
// docs/plan/README.md, which it links, for the read tool. Each run goes once with the code-search
// flag on and the reviewer's own delphi-code index, and once with it off, on Sonnet 5.5. Prints
// what each findings pass read and searched, the reads a round after an ask made again, and its
// tokens; writes the analyses to evals/results/code-search-reading/.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createDelphiCodeSearch, findDelphiCode } from "../src/adapters/delphi/index.ts";
import { createClaudeCodeAnalysisModel, createRunClaude } from "../src/adapters/model/index.ts";
import { createTreeSitterCodeParser } from "../src/adapters/treesitter/index.ts";
import type { PullRequestFixture } from "../src/application/testing/index.ts";
import type { Analysis } from "../src/domain/review/index.ts";
import { gitDiff } from "./git-diff.ts";
import type { CaseGuidance } from "./guidance.ts";
import { analyzeCase, quietLogger } from "./harness.ts";
import { outsideFiles, pullRequestFixture } from "./spikes/delphi-ask-in-answer/fixture.ts";

const COMMIT = "5889e2e3";
const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "1" },
    // "rename": the ask spike's payment rename in place of megareviewer's commit, with the same
    // harness, for a pass that has a consumer to search for.
    pr: { type: "string", default: "megareviewer" },
  },
});
const runs = Number(values.runs);

const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" });
const at = (commit: string, path: string): string => git("show", `${commit}:${path}`);
const base = `${COMMIT}^`;
const sha = (commit: string) => git("rev-parse", commit).trim();
const changed = git("diff", "--name-only", base, COMMIT).trim().split("\n");
const baseFiles = Object.fromEntries(changed.map((path) => [path, at(base, path)]));
const headFiles = Object.fromEntries(changed.map((path) => [path, at(COMMIT, path)]));
const subject = git("log", "-1", "--format=%s", COMMIT).trim();

const ownCommit: PullRequestFixture = {
  name: "megareviewer-status-field",
  pullRequest: {
    ref: { repo: { host: "github", owner: "markdorofeev", repo: "megareviewer" }, number: 1 },
    url: "https://github.com/markdorofeev/megareviewer/pull/1",
    title: subject,
    description:
      "The status the HTTP API answers says where repositories are downloaded to, so the main page can say it.",
    author: { id: "dev", name: "A developer" },
    sourceBranch: "status-download-folder",
    targetBranch: "main",
    baseSha: sha(base),
    headSha: sha(COMMIT),
    commits: [{ sha: sha(COMMIT), message: subject, author: "A developer" }],
    createdAt: "2026-12-08T10:00:00Z",
    updatedAt: "2026-12-08T10:00:00Z",
    diff: gitDiff(baseFiles, headFiles),
  },
  baseFiles,
  headFiles,
  tickets: [],
};

const rename = values.pr === "rename";
const fixture = rename ? pullRequestFixture("rename") : ownCommit;

/** CLAUDE.md as it was then, the files it imports, and the plan's README, which it links. */
const guidance: CaseGuidance = {
  preferences: [],
  guidelines: [{ path: "CLAUDE.md", content: at(base, "CLAUDE.md") }],
  imported: ["MISSION.md", "DESIGN.md", "ARCHITECTURE.md", "ENGINEERING.md"].map((path) => ({
    path,
    content: at(base, path),
  })),
  linked: [{ path: "docs/plan/README.md", content: at(base, "docs/plan/README.md") }],
};

const parser = await createTreeSitterCodeParser({
  grammarsDir: fileURLToPath(new URL("../src/adapters/treesitter/grammars", import.meta.url)),
});
const search = createDelphiCodeSearch({
  command: findDelphiCode(homedir(), process.env.PATH) ?? "delphi-code",
  env: process.env,
  logger: quietLogger(),
});
const out = fileURLToPath(new URL("./results/code-search-reading/", import.meta.url));
mkdirSync(out, { recursive: true });

const show = (label: string, analysis: Analysis, took: number) => {
  console.log(`\n## ${label}: ${took.toFixed(1)} s, ${analysis.findings.length} findings`);
  for (const call of analysis.modelCalls.filter((one) => one.pass === "findings")) {
    const searches = call.searches ?? [];
    const read = call.reads.filter((one) => one.outcome === "read");
    const paths = read.map((one) => one.path);
    const again = paths.filter((path, index) => paths.indexOf(path) !== index);
    console.log(
      `findings #${call.attempt}: ${call.outcome}, ${(call.durationMs / 1000).toFixed(1)} s, ${call.session?.turns ?? 0} turns, ${searches.length} searches, ${read.length} reads`,
    );
    for (const one of searches) console.log(`  Searched “${one.query}”: ${one.hits.length} hits`);
    for (const one of call.reads) {
      const lines = one.fromLine === null ? "" : `:${one.fromLine}-${one.toLine}`;
      console.log(
        `  R${one.round ?? "?"} ${one.tool ?? "read"} ${one.outcome} ${one.path}${lines}`,
      );
    }
    console.log(`  read again in one call: ${again.length === 0 ? "nothing" : again.join(", ")}`);
  }
  for (const usage of analysis.usage.filter((one) => one.pass === "findings")) {
    const fresh = usage.inputTokens + usage.cacheWriteTokens;
    const cost = (usage.costUsd ?? 0).toFixed(4);
    console.log(
      `  usage: in ${fresh}, cache read ${usage.cacheReadTokens}, out ${usage.outputTokens}, $${cost}`,
    );
  }
  const total = analysis.usage.reduce((sum, usage) => sum + (usage.costUsd ?? 0), 0);
  console.log(`  run: $${total.toFixed(4)} at API prices`);
};

for (let run = 1; run <= runs; run += 1) {
  for (const on of [true, false]) {
    const label = `search ${on ? "on" : "off"}, run ${run}`;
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
      timeoutMs: 15 * 60 * 1000,
      guidance,
      ...(rename ? { checkoutFiles: outsideFiles(fixture) } : {}),
      ...(on ? { codeSearch: search } : {}),
    });
    const took = (performance.now() - started) / 1000;
    if (!result.ok) {
      console.log(`\n## ${label}: failed: ${result.error}`);
      continue;
    }
    show(label, result.value.analysis, took);
    writeFileSync(
      `${out}${values.pr}-${on ? "on" : "off"}-${run}.json`,
      `${JSON.stringify({ seconds: took, analysis: result.value.analysis }, null, 2)}\n`,
    );
  }
}
search.stop();
