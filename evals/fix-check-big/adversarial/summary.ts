// Sums up results files, free: node evals/fix-check-big/adversarial/summary.ts <results.json>...
// Prints, by arm, the scores over the calls made, every false addressed and wrong answer, the
// seconds, tokens and cost, what the line check did, and each thread's verdicts across runs, as
// Markdown for the report.

import { readFileSync } from "node:fs";

interface Result {
  readonly arm: string;
  readonly run: number;
  readonly scenario: string;
  readonly thread: string;
  readonly trap: string;
  readonly outdated: boolean;
  readonly accepts: readonly string[];
  readonly withoutCall: string | null;
  readonly forced: boolean;
  readonly answered: string | null;
  readonly kept: string | null;
  readonly lineCheck: string | null;
  readonly reason: string | null;
  readonly problems: readonly string[];
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly seconds: number | null;
  readonly inputChars: number;
  readonly usage: {
    readonly input: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
    readonly costUsd: number | null;
  } | null;
  readonly error: string | null;
}

interface ResultsFile {
  readonly effort: string;
  readonly results: readonly Result[];
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Name one or more results files.");
  process.exit(1);
}
const all = files.flatMap((path) => {
  const parsed: ResultsFile = JSON.parse(readFileSync(path, "utf8"));
  return parsed.results.map((one) => ({
    ...one,
    arm: parsed.effort === "low" ? one.arm : `${one.arm}@${parsed.effort}`,
  }));
});

const quantile = (values: readonly number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
};

const arms = [...new Set(all.map((one) => one.arm))];
for (const arm of arms) {
  const of = all.filter((one) => one.arm === arm);
  const called = of.filter((one) => one.withoutCall === null && one.error === null);
  const scored = called.filter((one) => !one.forced);
  const failed = of.filter((one) => one.error !== null);
  const noCall = of.filter((one) => one.withoutCall !== null);
  const seconds = called.flatMap((one) => (one.seconds === null ? [] : [one.seconds]));
  const cost = called.reduce((sum, one) => sum + (one.usage?.costUsd ?? 0), 0);
  const tokensIn = called.map(
    (one) => (one.usage?.input ?? 0) + (one.usage?.cacheRead ?? 0) + (one.usage?.cacheWrite ?? 0),
  );
  const sum = (pick: (usage: NonNullable<Result["usage"]>) => number) =>
    called.reduce((total, one) => total + (one.usage === null ? 0 : pick(one.usage)), 0);
  const lineChecks = ["accepted", "mended", "rejected"].map(
    (kind) => `${kind} ${called.filter((one) => one.lineCheck === kind).length}`,
  );
  console.log(`## ${arm}\n`);
  console.log("| | |\n|---|---|");
  console.log(`| Right | ${scored.filter((one) => one.right).length} / ${scored.length} calls |`);
  console.log(
    `| False *addressed* | ${scored.filter((one) => one.falseAddressed).length} (forced calls: ${called.filter((one) => one.forced && one.falseAddressed).length}) |`,
  );
  console.log(`| Failed calls | ${failed.length} |`);
  console.log(`| No call (server) | ${noCall.length} |`);
  console.log(
    `| Seconds a call | median ${quantile(seconds, 0.5).toFixed(1)}, p90 ${quantile(seconds, 0.9).toFixed(1)}, longest ${quantile(seconds, 1).toFixed(1)} |`,
  );
  console.log(
    `| Tokens in a call | median ${Math.round(quantile(tokensIn, 0.5))}, longest ${Math.round(quantile(tokensIn, 1))} |`,
  );
  console.log(
    `| Tokens, all calls | ${sum((one) => one.input)} in, ${sum((one) => one.cacheRead)} read from the cache, ${sum((one) => one.cacheWrite)} written, ${sum((one) => one.output)} out |`,
  );
  console.log(
    `| Cost | $${cost.toFixed(2)}, $${(cost / Math.max(1, called.length)).toFixed(3)} a thread |`,
  );
  console.log(`| Line check | ${lineChecks.join(", ")} |\n`);

  const wrong = called.filter((one) => !one.right);
  if (wrong.length > 0) {
    console.log("| Thread | Run | Accepts | Answered → kept | Reason |\n|---|---|---|---|---|");
    for (const one of wrong) {
      console.log(
        `| ${one.scenario}/${one.thread}${one.forced ? " (forced)" : ""} | ${one.run} | ${one.accepts.join(", ")} | ${one.answered} → ${one.kept}${one.falseAddressed ? " **FALSE ADDRESSED**" : ""} | ${(one.reason ?? "").replaceAll("|", "\\|")} |`,
      );
    }
    console.log("");
  }

  console.log(
    "| Thread | Outdated | Accepts | Verdicts by run | Seconds | Tokens in |\n|---|---|---|---|---|---|",
  );
  const threads = [...new Set(of.map((one) => `${one.scenario}/${one.thread}`))];
  for (const key of threads) {
    const runs = of.filter((one) => `${one.scenario}/${one.thread}` === key);
    const first = runs[0];
    if (first === undefined) continue;
    const verdicts = runs.map((one) =>
      one.withoutCall !== null
        ? "no call"
        : one.error !== null
          ? "failed"
          : `${one.kept}${one.kept !== one.answered ? ` (was ${one.answered})` : ""}${one.right ? "" : one.falseAddressed ? " ✗✗" : " ✗"}`,
    );
    console.log(
      `| ${key}${first.forced ? " (forced)" : ""} | ${first.outdated ? "yes" : "no"} | ${first.accepts.join(", ")} | ${verdicts.join("; ")} | ${runs.map((one) => one.seconds?.toFixed(1) ?? "—").join(", ")} | ${runs.map((one) => (one.usage === null ? "—" : one.usage.input + one.usage.cacheRead + one.usage.cacheWrite)).join(", ")} |`,
    );
  }
  console.log("");
}
