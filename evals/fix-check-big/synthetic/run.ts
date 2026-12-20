// Runs the fix check on the synthetic big PR (threads.ts, build.sh) as the server runs a round:
// one shared input for every thread, the first call alone until it's answering, then the rest at
// most four at once. Each answer goes through the server's line check, and what's kept is scored
// against the thread's label.
//
//   node evals/fix-check-big/synthetic/run.ts --repo <dir from build.sh> [--yes] [--runs <n>]
//     [--effort low|medium|high] [--model <id>] [--placement github|by-text] [--arm <name>]
//     [--set main|hard|all] [--only <thread id prefix>]...
//
// --placement github (the default) places a thread the way GitHub's API does: at its line now when
// the push left that line alone, else outdated, with no line. by-text places every thread at its
// line's text now, as evals/fix-check-score.ts does, for comparison. Without --yes it prints the
// round's size and an estimate at API prices, and stops. Results go to results/<arm>-<time>.json.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  claudeCodeFixCheckWindow,
  claudeCodeStatus,
  createClaudeCodeOneCall,
  createRunClaude,
  FIX_CHECK_CALL,
  fixCheckerOn,
} from "../../../src/adapters/model/index.ts";
import { FIX_CHECK_EFFORT } from "../../../src/adapters/model/shared/fix-check-call.ts";
import {
  fixCheckMessage,
  fixCheckPrefix,
} from "../../../src/adapters/model/shared/prompts/fix-check.ts";
import {
  checkedThread,
  fixCheckInputOf,
  MAX_CHECKS_AT_ONCE,
} from "../../../src/application/use-cases/fix-checks.ts";
import { type FileChange, parseUnifiedDiff } from "../../../src/domain/diff/index.ts";
import {
  checkAnswer,
  Effort,
  type FixVerdict,
  type ReviewThread,
  sinceLastReview,
  writtenLines,
} from "../../../src/domain/review/index.ts";
import { quietLogger } from "../../harness.ts";
import { plannedOnClaudeCode } from "../sized.ts";
import { type BigThread, bigThreads, DESCRIPTION, hardThreads, TITLE } from "./threads.ts";

const { values } = parseArgs({
  options: {
    repo: { type: "string" },
    yes: { type: "boolean", default: false },
    runs: { type: "string", default: "1" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    effort: { type: "string", default: FIX_CHECK_EFFORT },
    placement: { type: "string", default: "github" },
    arm: { type: "string" },
    only: { type: "string", multiple: true },
    set: { type: "string", default: "main" },
  },
});
if (values.repo === undefined) {
  console.error("Pass --repo <dir>, a repository built by evals/fix-check-big/synthetic/build.sh");
  process.exit(1);
}
const repo = values.repo;
const effort = Effort.parse(values.effort);
const runs = Number(values.runs);
const placement = values.placement === "by-text" ? "by-text" : "github";
const set = values.set === "all" ? "all" : values.set === "hard" ? "hard" : "main";
const arm = values.arm ?? `${set}-${effort}-${placement}`;

const REVIEWER = { id: "reviewer", name: "Riley Reviewer" };
const AUTHOR = { id: "author", name: "Avery Author" };
const LAST_REVIEW_AT = "2026-12-01T10:00:00Z";

const git = (...args: string[]): string =>
  execFileSync("git", ["-c", "core.abbrev=7", ...args], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
const parsed = (diff: string): FileChange[] => {
  const files = parseUnifiedDiff(diff);
  if (!files.ok) throw new Error(`Bad diff at line ${files.error.line}`);
  return files.value;
};
/** The PR's diff against its base, as a host gives it. */
const prDiff = (head: string) =>
  parsed(git("diff", "--no-color", "--no-ext-diff", "-M", `base...${head}`));
const show = (ref: string, path: string): string => git("show", `${ref}:${path}`);
/** The head the reviewer last reviewed, which their comments were written on. */
const REVIEWED_SHA = git("rev-parse", "reviewed").trim();

/** Where each line of `path` at `reviewed` is at `now`, or null when the push changed it. */
const lineMap = (path: string): ((line: number) => number | null) => {
  const diff = git("diff", "--no-color", "-U0", "reviewed", "now", "--", path);
  const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(
    (match) => ({
      oldStart: Number(match[1]),
      oldLines: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newLines: match[4] === undefined ? 1 : Number(match[4]),
    }),
  );
  return (line) => {
    let shift = 0;
    for (const hunk of hunks) {
      // With -U0 a hunk that only adds starts after its old line; one that removes covers them.
      const oldEnd = hunk.oldStart + hunk.oldLines - 1;
      if (hunk.oldLines > 0 && line >= hunk.oldStart && line <= oldEnd) return null;
      const before = hunk.oldLines === 0 ? line <= hunk.oldStart : line < hunk.oldStart;
      if (before) break;
      shift += hunk.newLines - hunk.oldLines;
    }
    return line + shift;
  };
};

const lineOf = (content: string, text: string, where: string): number => {
  const lines = content.split("\n");
  const at = lines.indexOf(text);
  if (at === -1 || lines.lastIndexOf(text) !== at) {
    throw new Error(`${where}: the line isn't there once: ${text}`);
  }
  return at + 1;
};

/** The thread as the host would give it after the push. */
const toThread = (big: BigThread): ReviewThread => {
  const reviewed = show("reviewed", big.path);
  const first = lineOf(reviewed, big.lineText, `${big.id} at reviewed`);
  const last = big.endLineText === undefined ? first : lineOf(reviewed, big.endLineText, big.id);
  let line: number | null;
  let startLine: number | null;
  if (placement === "github") {
    const map = lineMap(big.path);
    const moved = Array.from({ length: last - first + 1 }, (_, at) => map(first + at));
    const kept = moved.every((one) => one !== null);
    line = kept ? map(last) : null;
    startLine = kept && last > first ? map(first) : null;
  } else {
    const now = show("now", big.path);
    const nowLines = now.split("\n");
    const at = nowLines.indexOf(big.lineText);
    line = at === -1 ? null : at + 1;
    const end = big.endLineText === undefined ? -1 : nowLines.indexOf(big.endLineText);
    startLine = line !== null && end > at ? line : null;
    if (startLine !== null) line = end + 1;
  }
  return {
    id: big.id,
    path: big.path,
    side: "new",
    line,
    startLine,
    originalLine: last,
    resolved: false,
    resolvedBy: null,
    outdated: line === null,
    can: { reply: true, resolve: true },
    comments: big.comments.map((comment, index) => ({
      id: `${big.id}-${index + 1}`,
      author: comment.author === "reviewer" ? REVIEWER : AUTHOR,
      body: comment.body,
      createdAt:
        comment.author === "reviewer"
          ? `2026-11-30T1${index}:00:00Z`
          : `2026-12-02T1${index}:00:00Z`,
      // GitHub keeps the commit a comment was written on: the reviewer's were on the reviewed head.
      originalCommit: comment.author === "reviewer" ? REVIEWED_SHA : null,
    })),
  };
};

const threadSet =
  set === "all" ? [...bigThreads, ...hardThreads] : set === "hard" ? hardThreads : bigThreads;
const selected = threadSet.filter(
  (big) => values.only === undefined || values.only.some((id) => big.id.startsWith(id)),
);
const then = prDiff("reviewed");
const files = prDiff("now");
const delta = sinceLastReview(
  { headSha: REVIEWED_SHA, at: LAST_REVIEW_AT, source: "host" },
  then,
  files,
);
if (delta === null) throw new Error("Nothing changed since the review");
const threads = selected.map(toThread);

/** As the server reads it, its lines then from the commit its comment was written on. */
const checkedOf = (thread: ReviewThread) =>
  checkedThread(
    thread,
    delta,
    { files },
    REVIEWER.id,
    writtenLines(
      thread,
      (() => {
        try {
          return show("reviewed", thread.path);
        } catch {
          return null;
        }
      })(),
    ),
  );

// The round's input, as checkFixes builds it, through fixCheckInputOf.
const paths = [...new Set(threads.map((thread) => thread.path))];
const showOrNull = (path: string): string | null => {
  try {
    return show("now", path);
  } catch {
    return null;
  }
};
const read = [...new Set([...paths, ...delta.gone.map((hunk) => hunk.path)])];
const { input: unfitted, gone } = fixCheckInputOf(
  { title: TITLE, description: DESCRIPTION },
  files,
  delta,
  paths,
  new Map(read.map((path) => [path, showOrNull(path)])),
);
const plans = plannedOnClaudeCode(unfitted, threads.map(checkedOf), values.model);
if (plans.some((plan) => plan.kind !== "shared")) {
  throw new Error("The round's shared input doesn't fit the model");
}
const input = unfitted;
const leftOut = input.files.flatMap((file) => (file.leftOut === null ? [] : [file.path]));
const prefix = fixCheckPrefix(input);
const classes: Record<string, number> = {};
for (const one of delta.hunks) classes[one.class] = (classes[one.class] ?? 0) + 1;

console.log(
  `${threads.length} threads × ${runs} rounds on Claude Code with ${values.model} at ${effort} effort, placement ${placement}.`,
);
console.log(
  `Delta: ${JSON.stringify(classes)} hunks; input ${input.hunks.length} hunks, ${input.files.length} files, ${prefix.length} chars of prefix; left out: ${leftOut.length === 0 ? "none" : leftOut.join(", ")}.`,
);
console.log(
  `Threads outdated (no line): ${
    threads
      .filter((thread) => thread.line === null)
      .map((thread) => thread.id)
      .join(", ") || "none"
  }.`,
);
// Calibrated on this case's runs: numbered code is about 2.1 chars a token; a round's first call
// costs about $4/M tokens to write the prefix to the cache; a later call reads it at about $0.10/M
// and writes its own thread (~1k tokens); answers are 170-480 tokens out at $15/M.
const prefixTokens = prefix.length / 2.1 + 2000;
const perRound =
  (prefixTokens * 4 +
    (threads.length - 1) * (prefixTokens * 0.1 + 1000 * 4) +
    threads.length * 300 * 15) /
  1e6;
console.log(
  `Estimate at API prices: $${(perRound * runs).toFixed(2)} ($${perRound.toFixed(2)} a round).`,
);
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
const checker = fixCheckerOn(
  createClaudeCodeOneCall({
    run: base,
    billing: status.billing,
    model: values.model,
    logger: quietLogger((line) => console.error(line)),
  }),
  claudeCodeFixCheckWindow(values.model),
  { ...FIX_CHECK_CALL, effort },
);

/** As the use case's limiter: at most `limit` tasks at once, in the order they're queued. */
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

interface Result {
  readonly arm: string;
  readonly round: number;
  readonly place: number;
  readonly thread: string;
  readonly outdated: boolean;
  readonly accepts: readonly FixVerdict[];
  readonly answered: FixVerdict | null;
  readonly kept: FixVerdict | null;
  /** accepted: kept as answered; mended: lines dropped or the verdict changed; rejected: failed. */
  readonly lineCheck: "accepted" | "mended" | "rejected";
  readonly right: boolean;
  readonly falseAddressed: boolean;
  readonly reason: string | null;
  readonly lines: unknown;
  readonly problems: readonly string[];
  readonly startedMs: number;
  readonly seconds: number;
  readonly inputChars: number;
  readonly tokens: {
    readonly input: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly output: number;
  } | null;
  readonly costUsd: number | null;
  readonly error: string | null;
}

const results: Result[] = [];
const roundStarted: number[] = [];
const roundSeconds: number[] = [];
for (let round = 1; round <= runs; round += 1) {
  const slots = limiter(MAX_CHECKS_AT_ONCE);
  const { promise: cached, resolve: answering } = Promise.withResolvers<void>();
  const t0 = Date.now();
  roundStarted.push(t0);
  await Promise.all(
    threads.map(async (thread, place) => {
      const big = selected[place];
      if (big === undefined) return;
      if (place > 0) await cached;
      await slots(async () => {
        const checked = checkedOf(thread);
        const started = Date.now();
        const called = await checker.check(input, checked, { onAnswering: answering });
        const seconds = (Date.now() - started) / 1000;
        if (place === 0) answering();
        const inputChars =
          FIX_CHECK_CALL.systemPrompt.length + 2 + prefix.length + fixCheckMessage(checked).length;
        if (!called.ok) {
          console.log(`#${round} ${big.id}: failed, ${called.error.message}`);
          results.push({
            arm,
            round,
            place,
            thread: big.id,
            outdated: thread.line === null,
            accepts: big.accepts,
            answered: null,
            kept: null,
            lineCheck: "rejected",
            right: false,
            falseAddressed: false,
            reason: null,
            lines: null,
            problems: [],
            startedMs: started - t0,
            seconds,
            inputChars,
            tokens: null,
            costUsd: null,
            error: called.error.message,
          });
          return;
        }
        const kept = checkAnswer(called.value.answer, thread, delta, files, gone);
        const right = big.accepts.includes(kept.verdict);
        const falseAddressed = kept.verdict === "addressed" && !big.accepts.includes("addressed");
        const { usage } = called.value;
        console.log(
          `#${round} ${big.id}: ${called.value.answer.verdict} → ${kept.verdict} ` +
            `(${right ? "right" : "WRONG"}${falseAddressed ? ", FALSE ADDRESSED" : ""}), ` +
            `${seconds.toFixed(1)} s, ${usage.inputTokens}+${usage.cacheReadTokens}r+${usage.cacheWriteTokens}w in, ${usage.outputTokens} out — ${kept.reason}` +
            (kept.problems.length > 0 ? ` [${kept.problems.join("; ")}]` : ""),
        );
        results.push({
          arm,
          round,
          place,
          thread: big.id,
          outdated: thread.line === null,
          accepts: big.accepts,
          answered: called.value.answer.verdict,
          kept: kept.verdict,
          lineCheck:
            kept.problems.length > 0 || kept.verdict !== called.value.answer.verdict
              ? "mended"
              : "accepted",
          right,
          falseAddressed,
          reason: kept.reason,
          lines: kept.lines,
          problems: kept.problems,
          startedMs: started - t0,
          seconds,
          inputChars,
          tokens: {
            input: usage.inputTokens,
            cacheRead: usage.cacheReadTokens,
            cacheWrite: usage.cacheWriteTokens,
            output: usage.outputTokens,
          },
          costUsd: usage.costUsd,
          error: null,
        });
      });
    }),
  );
  roundSeconds.push((Date.now() - t0) / 1000);
  console.log(`Round ${round} took ${roundSeconds.at(-1)?.toFixed(1)} s.`);
}

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
const seconds = results.map((one) => one.seconds).sort((a, b) => a - b);
const cost = results.reduce((sum, one) => sum + (one.costUsd ?? 0), 0);
const summary = {
  arm,
  model: values.model,
  effort,
  placement,
  set,
  claudeCode: status.version,
  threads: threads.length,
  rounds: runs,
  right: results.filter((one) => one.right).length,
  total: results.length,
  falseAddressed: results
    .filter((one) => one.falseAddressed)
    .map((one) => `${one.thread} #${one.round}`),
  failed: results.filter((one) => one.error !== null).length,
  mended: results.filter((one) => one.lineCheck === "mended").length,
  medianSeconds: quantile(seconds, 0.5),
  p90Seconds: quantile(seconds, 0.9),
  roundSeconds,
  costUsd: cost,
  costPerThreadUsd: results.length === 0 ? 0 : cost / results.length,
  prefixChars: prefix.length,
  inputHunks: input.hunks.length,
  inputFiles: input.files.map((file) => file.path),
  leftOut,
  deltaClasses: classes,
  outdated: threads.filter((thread) => thread.line === null).map((thread) => thread.id),
};
console.log(`\n${JSON.stringify({ ...summary, inputFiles: undefined }, null, 2)}`);
const folder = new URL("./results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const file = new URL(`${arm}-${new Date().toISOString().replaceAll(":", "-")}.json`, folder);
writeFileSync(file, `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(`Wrote ${file.pathname}`);
