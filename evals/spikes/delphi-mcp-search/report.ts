// The shared measures from the runs' summaries: node report.ts <case>...
// Reads evals/results/delphi-mcp-search/<case>.summary.json, which run.ts writes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT } from "./fixture.ts";
import type { Ran } from "./run.ts";

/** A finding resting on a hit from outside the scenario: auth-js, supabase, webauthn. */
const UNRELATED = /supabase|auth-js|webauthn|GoTrue/i;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

for (const name of process.argv.slice(2)) {
  const runs = JSON.parse(readFileSync(join(OUT, `${name}.summary.json`), "utf8")) as Ran[];
  const searches = runs.flatMap((run) => run.searches);
  const unrelated = runs.flatMap((run) =>
    (run.findings ?? []).filter((finding) =>
      UNRELATED.test(`${finding.title} ${finding.explanation}`),
    ),
  );
  console.log(`\n${name}: ${runs.length} runs`);
  console.log(`  names orders: ${runs.filter((run) => run.namesOrders).length}/${runs.length}`);
  console.log(`  parsed: ${runs.filter((run) => run.parsed).length}/${runs.length}`);
  console.log(
    `  findings per run: ${runs.map((run) => run.findings?.length ?? "-").join(", ")}; resting on unrelated hits: ${unrelated.length}`,
  );
  console.log(
    `  searches per run: ${runs.map((run) => run.searches.length).join(", ")}; hits kept ${searches.reduce((sum, search) => sum + search.kept.length, 0)}; bytes per run ${runs.map((run) => run.searches.reduce((sum, search) => sum + search.bytes, 0)).join(", ")}`,
  );
  console.log(
    `  search ms: ${searches.map((search) => search.ms).join(", ") || "-"}; per run ${runs.map((run) => run.searches.reduce((sum, search) => sum + search.ms, 0)).join(", ")}`,
  );
  console.log(
    `  seconds: ${runs.map((run) => run.seconds.toFixed(1)).join(", ")}; median ${median(runs.map((run) => run.seconds)).toFixed(1)}`,
  );
  console.log(`  turns: ${runs.map((run) => run.turns).join(", ")}`);
  const cost = runs.map((run) => run.costUsd ?? 0);
  console.log(
    `  cost: ${cost.map((value) => value.toFixed(4)).join(", ")}; median ${median(cost).toFixed(4)}, total ${cost.reduce((a, b) => a + b, 0).toFixed(4)}`,
  );
  for (const key of ["input", "cacheRead", "cacheWrite", "output"] as const) {
    const values = runs.map((run) => run.usage[key] ?? 0);
    console.log(`  ${key}: ${values.join(", ")}; median ${median(values)}`);
  }
  for (const finding of unrelated) console.log(`  unrelated: ${finding.title}`);
}
