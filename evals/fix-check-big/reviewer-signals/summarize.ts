// Scores a results file against the reviewer-signal labels and the hand checks, free:
// node evals/fix-check-big/reviewer-signals/summarize.ts <results name>...
// Agreement is with the signal's label (unknown ones aren't scored); "right" is against the hand
// check where there is one, else the label. A false addressed is an addressed where neither accepts it.

import { readFileSync } from "node:fs";

interface Result {
  name: string;
  project: string;
  round: string;
  run: number;
  label: string;
  outdated: boolean;
  leftOut: string[];
  prLines: number;
  sinceLines: number;
  chars: number;
  seconds: number;
  answered?: string;
  kept?: string;
  reason?: string;
  lineCheck?: string;
  problems?: string[];
  costUsd?: number | null;
  tokens?: { input: number; cacheRead: number; cacheWrite: number; output: number };
  error: string | null;
}
interface HandCheck {
  name: string;
  accepts: string[];
  labelRight: boolean | null;
  why: string;
}

const hand = new Map(
  (
    JSON.parse(readFileSync(new URL("./hand-checks.json", import.meta.url), "utf8")) as HandCheck[]
  ).map((one) => [one.name, one] as const),
);

const pct = (a: number, b: number) => (b === 0 ? "–" : `${Math.round((100 * a) / b)}%`);
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
};

for (const name of process.argv.slice(2)) {
  const file = JSON.parse(
    readFileSync(new URL(`./results/${name}.json`, import.meta.url), "utf8"),
  ) as {
    model: string;
    effort: string;
    results: Result[];
  };
  const results = file.results;
  const ok = results.filter((one) => one.error === null);
  const accepts = (one: Result): string[] | null =>
    hand.get(one.name)?.accepts ?? (one.label === "unknown" ? null : [one.label]);
  const scored = ok.filter((one) => accepts(one) !== null);
  const right = scored.filter((one) => accepts(one)?.includes(one.kept ?? "") === true);
  const falseAddressed = scored.filter(
    (one) => one.kept === "addressed" && accepts(one)?.includes("addressed") !== true,
  );
  const labeled = ok.filter((one) => one.label !== "unknown");
  const agree = labeled.filter((one) => one.kept === one.label);
  const seconds = ok.map((one) => one.seconds);
  const cost = ok.reduce((sum, one) => sum + (one.costUsd ?? 0), 0);
  const threads = new Set(ok.map((one) => one.name)).size;
  const tokens = ok.map((one) =>
    one.tokens ? one.tokens.input + one.tokens.cacheRead + one.tokens.cacheWrite : 0,
  );
  console.log(`\n## ${name}: ${file.model} at ${file.effort}`);
  console.log(`calls ${results.length}, failed ${results.length - ok.length}, threads ${threads}`);
  console.log(
    `right ${right.length} / ${scored.length} (${pct(right.length, scored.length)}), against hand checks where there are, else labels`,
  );
  console.log(
    `false addressed ${falseAddressed.length}: ${falseAddressed.map((one) => `${one.name}#${one.run}`).join(", ")}`,
  );
  console.log(
    `agreement with the signal labels ${agree.length} / ${labeled.length} (${pct(agree.length, labeled.length)})`,
  );
  for (const label of ["addressed", "not-addressed", "explained"]) {
    const these = labeled.filter((one) => one.label === label);
    const kept: Record<string, number> = {};
    for (const one of these) kept[one.kept ?? "?"] = (kept[one.kept ?? "?"] ?? 0) + 1;
    console.log(
      `  ${label}: ${these.filter((one) => one.kept === label).length} / ${these.length}; answers ${JSON.stringify(kept)}`,
    );
  }
  const unknown: Record<string, number> = {};
  for (const one of ok.filter((one) => one.label === "unknown"))
    unknown[one.kept ?? "?"] = (unknown[one.kept ?? "?"] ?? 0) + 1;
  console.log(`  unknown: answers ${JSON.stringify(unknown)}`);
  console.log(
    `seconds median ${quantile(seconds, 0.5).toFixed(1)}, p90 ${quantile(seconds, 0.9).toFixed(1)}, max ${Math.max(...seconds).toFixed(1)}`,
  );
  console.log(
    `input tokens median ${quantile(tokens, 0.5)}, p90 ${quantile(tokens, 0.9)}, max ${Math.max(...tokens)}; chars median ${quantile(
      ok.map((one) => one.chars),
      0.5,
    )}, max ${Math.max(...ok.map((one) => one.chars))}`,
  );
  const sum = (pick: (t: NonNullable<Result["tokens"]>) => number) =>
    ok.reduce((n, one) => n + (one.tokens ? pick(one.tokens) : 0), 0);
  console.log(
    `tokens: ${sum((t) => t.input)} fresh, ${sum((t) => t.cacheRead)} cache read, ${sum((t) => t.cacheWrite)} cache write, ${sum((t) => t.output)} out`,
  );
  console.log(
    `cost $${cost.toFixed(2)}, $${(cost / ok.length).toFixed(3)} a call, $${(cost / threads).toFixed(3)} a thread over all runs`,
  );
  const lineChecks: Record<string, number> = {};
  for (const one of ok)
    lineChecks[one.lineCheck ?? "?"] = (lineChecks[one.lineCheck ?? "?"] ?? 0) + 1;
  console.log(
    `line check ${JSON.stringify(lineChecks)}; outdated threads ${new Set(ok.filter((o) => o.outdated).map((o) => o.name)).size}; calls with a file left out ${ok.filter((o) => o.leftOut.length > 0).length}`,
  );
  const unstable = [...new Set(ok.map((one) => one.name))].filter(
    (thread) => new Set(ok.filter((one) => one.name === thread).map((one) => one.kept)).size > 1,
  );
  console.log(`unstable across runs ${unstable.length}: ${unstable.join(", ")}`);
  console.log("disagreements with the label:");
  for (const thread of [...new Set(ok.map((one) => one.name))]) {
    const runs = ok.filter((one) => one.name === thread);
    const first = runs[0];
    if (first === undefined || first.label === "unknown") continue;
    if (runs.every((one) => one.kept === first.label)) continue;
    console.log(
      `  ${thread} [${first.label}${hand.has(thread) ? `, hand ${hand.get(thread)?.accepts.join("/")}` : ""}]: ${runs.map((one) => `${one.answered}→${one.kept}`).join(", ")} — ${first.reason}`,
    );
  }
}
