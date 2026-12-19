// Free: the scale eval's results as the report's tables. node evals/fix-check-big/scale/report.ts [results...]
// Without files, reads every results file. A file run before the eval had its last two threads
// has 9 a round.

import { readdirSync, readFileSync } from "node:fs";

interface Call {
  run: number;
  thread: string;
  accepts: string[];
  answered: string | null;
  kept: string | null;
  lineCheck: "accepted" | "mended" | null;
  problems: string[];
  reason: string | null;
  right: boolean;
  falseAddressed: boolean;
  startedAt: number;
  seconds: number;
  startupSeconds: number | null;
  toFirstEventSeconds: number | null;
  apiSeconds: number | null;
  promptChars: number;
  inputTokens: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  error: string | null;
}

interface Result {
  size: string;
  changedLines: number;
  hunks: number;
  model: string;
  effort: string;
  budget: number;
  leftOut: string[];
  promptChars: number;
  rounds: { run: number; wallSeconds: number }[];
  calls: Call[];
}

const RESULTS = new URL("./results/", import.meta.url);
const files =
  process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(RESULTS)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => new URL(name, RESULTS).pathname);

const quantile = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? Number.NaN;
};
const f1 = (n: number) => (Number.isNaN(n) ? "—" : n.toFixed(1));
const f2 = (n: number) => (Number.isNaN(n) ? "—" : n.toFixed(2));
const short = (model: string) => model.replace("claude-", "").replace("-5-5", " 5.5");

console.log(
  "| Size | Changed lines | Model | Effort | Threads | Right | False addressed | Failed, no call | Mended | Median s | p90 s | First call s | Round wall s | Tokens a call | Chars/token | $ a thread | $ a round | Cache read a round |",
);
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const path of files) {
  const result = JSON.parse(readFileSync(path, "utf8")) as Result;
  const called = result.calls.filter((call) => call.costUsd !== null);
  const secs = called.map((call) => call.seconds);
  const firsts = result.rounds.map((round) => {
    const first = called.filter((call) => call.run === round.run && call.startedAt < 50);
    return Math.max(0, ...first.map((call) => call.seconds));
  });
  const tokens = called.map(
    (call) => (call.inputTokens ?? 0) + (call.cacheRead ?? 0) + (call.cacheWrite ?? 0),
  );
  const perToken = called.map((call, i) => call.promptChars / (tokens[i] ?? 1));
  const cost = called.reduce((sum, call) => sum + (call.costUsd ?? 0), 0);
  const read = called.reduce((sum, call) => sum + (call.cacheRead ?? 0), 0);
  const roundsRun = result.rounds.length;
  const threads = result.calls.length / roundsRun;
  console.log(
    `| ${result.size} | ${result.changedLines} | ${short(result.model)} | ${result.effort} | ${threads} | ${result.calls.filter((c) => c.right).length}/${result.calls.length} | ${result.calls.filter((c) => c.falseAddressed).length} | ${result.calls.filter((c) => c.costUsd === null).length} | ${called.filter((c) => c.lineCheck === "mended").length} | ${f1(quantile(secs, 0.5))} | ${f1(quantile(secs, 0.9))} | ${firsts.map(f1).join(", ")} | ${result.rounds.map((r) => f1(r.wallSeconds)).join(", ")} | ${Math.round(quantile(tokens, 0.5) / 1000)}k | ${f2(quantile(perToken, 0.5))} | ${f2(cost / Math.max(1, called.length))} | ${f2(cost / roundsRun)} | ${Math.round(read / roundsRun / 1000)}k |`,
  );
}

console.log("\nWrong and mended answers:\n");
for (const path of files) {
  const result = JSON.parse(readFileSync(path, "utf8")) as Result;
  for (const call of result.calls) {
    if (call.costUsd === null || (call.right && call.lineCheck === "accepted")) continue;
    console.log(
      `- ${result.size} ${short(result.model)} ${result.effort} #${call.run} ${call.thread}: ${call.answered} → ${call.kept} (${call.right ? "right" : "wrong"}); ${call.problems.join("; ")}`,
    );
  }
}

console.log("\nTime a call, split (median s): spawn to init, init to first event, API, whole:\n");
for (const path of files) {
  const result = JSON.parse(readFileSync(path, "utf8")) as Result;
  const called = result.calls.filter((call) => call.costUsd !== null);
  const med = (pick: (call: Call) => number | null) =>
    f2(
      quantile(
        called.flatMap((call) => (pick(call) === null ? [] : [pick(call) ?? 0])),
        0.5,
      ),
    );
  console.log(
    `- ${result.size} ${short(result.model)} ${result.effort}: ${med((c) => c.startupSeconds)}, ${med((c) => c.toFirstEventSeconds)}, ${med((c) => c.apiSeconds)}, ${med((c) => c.seconds)}; output tokens median ${med((c) => c.outputTokens)}`,
  );
}
