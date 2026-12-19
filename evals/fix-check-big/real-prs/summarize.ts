// Prints the numbers the report rests on from the runs' results:
// node evals/fix-check-big/real-prs/summarize.ts <arm prefix>...
// An arm is every results file whose name starts with the prefix, so the default arm can be run in
// parts (`default-ggg`, `default-gitlab-a`, ...).

import { readdirSync, readFileSync } from "node:fs";

interface Result {
  readonly name: string;
  readonly series: string;
  readonly reviewer: string;
  readonly run: number;
  readonly accepts: readonly string[];
  readonly answered: string | null;
  readonly kept: string | null;
  readonly lineCheck: string;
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

const folder = new URL("./results/", import.meta.url);
const files = readdirSync(folder).filter((file) => file.endsWith(".json"));

const quantile = (values: readonly number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
};
const sum = (values: readonly number[]) => values.reduce((total, one) => total + one, 0);
const gitlab = (series: string) => series.startsWith("lsp-") || series.startsWith("vscode-");

for (const prefix of process.argv.slice(2)) {
  const results: Result[] = files
    .filter((file) => file.startsWith(prefix))
    .flatMap((file) => JSON.parse(readFileSync(new URL(file, folder), "utf8")).results);
  const answered = results.filter((one) => one.error === null);
  // A reviewer's first thread in a run writes the shared input to the cache; the rest read it.
  const firsts = new Set<Result>();
  const seen = new Set<string>();
  for (const one of results) {
    const key = `${one.run} ${one.series} ${one.reviewer}`;
    if (!seen.has(key)) firsts.add(one);
    seen.add(key);
  }
  const line = (label: string, picked: readonly Result[]) => {
    const ok = picked.filter((one) => one.error === null);
    const tokensIn = ok.map((one) =>
      one.tokens === null ? 0 : one.tokens.input + one.tokens.cacheRead + one.tokens.cacheWrite,
    );
    console.log(
      `| ${label} | ${picked.filter((one) => one.right).length} / ${picked.length} | ` +
        `${picked.filter((one) => one.falseAddressed).length} | ` +
        `${quantile(
          ok.map((one) => one.seconds),
          0.5,
        ).toFixed(1)} | ${quantile(
          ok.map((one) => one.seconds),
          0.9,
        ).toFixed(1)} | ${Math.round(quantile(tokensIn, 0.5) / 1000)}k | ` +
        `$${sum(ok.map((one) => one.costUsd ?? 0)).toFixed(2)} | ` +
        `$${(sum(ok.map((one) => one.costUsd ?? 0)) / Math.max(1, picked.length)).toFixed(3)} |`,
    );
  };
  console.log(
    `\n## ${prefix}: ${results.length} calls, ${results.length - answered.length} failed\n`,
  );
  console.log(
    "| Calls | Right | False addressed | Median s | p90 s | Median tokens in | Cost | A thread |",
  );
  console.log("|---|---|---|---|---|---|---|---|");
  line("All", results);
  line(
    "TypeScript (GitLab)",
    results.filter((one) => gitlab(one.series)),
  );
  line(
    "C (git mailing list)",
    results.filter((one) => !gitlab(one.series)),
  );
  line(
    "Outdated threads",
    results.filter((one) => one.outdated),
  );
  line(
    "Placed threads",
    results.filter((one) => !one.outdated),
  );
  line("First call of a round (cache write)", [...firsts]);
  line(
    "Later calls (cache read)",
    results.filter((one) => !firsts.has(one)),
  );
  console.log(
    `\nLine check: ${results.filter((one) => one.lineCheck === "accepted").length} accepted, ` +
      `${results.filter((one) => one.lineCheck === "mended").length} mended, ` +
      `${results.filter((one) => one.lineCheck === "failed").length} failed. ` +
      `Inputs with a file left out: ${results.filter((one) => one.leftOut.length > 0).length}. ` +
      `Largest input ${Math.max(...results.map((one) => one.chars))} chars.`,
  );
  const tokens = answered.flatMap((one) => (one.tokens === null ? [] : [one.tokens]));
  console.log(
    `Tokens: ${sum(tokens.map((one) => one.input))} in, ${sum(tokens.map((one) => one.cacheRead))} ` +
      `cache read, ${sum(tokens.map((one) => one.cacheWrite))} cache write, ` +
      `${sum(tokens.map((one) => one.output))} out.`,
  );
  const names = [...new Set(results.map((one) => one.name))];
  const unstable = names.filter(
    (name) => new Set(results.filter((one) => one.name === name).map((one) => one.kept)).size > 1,
  );
  console.log(`Threads whose verdict changed between runs: ${unstable.join(", ") || "none"}.`);
  console.log("\nWrong:");
  for (const one of results.filter((result) => !result.right)) {
    console.log(
      `- ${one.name} #${one.run}: ${one.answered ?? "—"} → ${one.kept ?? "—"}, label ${one.accepts.join("/")}` +
        `${one.outdated ? ", outdated" : ""}${one.error === null ? "" : `, ${one.error}`}`,
    );
  }
}
