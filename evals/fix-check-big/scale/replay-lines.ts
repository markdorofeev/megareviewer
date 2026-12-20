// Free: the line check of today on the answers of 2026-12-19, as the model wrote them.
// node evals/fix-check-big/scale/replay-lines.ts <clone> [<results name prefix>...]
// By default the answers of 2026-12-19; a prefix picks other results, as step 1's of 2026-12-20.
// A result keeps the lines the check kept and names each range it dropped, so the answer's own
// lines are both together. Each is checked again against its size's delta and diff, as the server
// would now, and each answer's verdict and lines are compared with what the old check kept.

import { readdirSync, readFileSync } from "node:fs";
import { checkAnswer, type FixLines, FixVerdict } from "../../../src/domain/review/index.ts";
import { scoreFixCheck } from "../../fix-check-score.ts";
import { type PreparedRound, prepareRound } from "./prepare.ts";
import { SIZE_HEADS } from "./sizes.ts";

const [repo, ...given] = process.argv.slice(2);
const prefixes = given.length > 0 ? given : ["2026-12-19"];
if (repo === undefined) throw new Error("Usage: replay-lines.ts <clone>");

const RESULTS = new URL("./results/", import.meta.url);

interface Kept {
  readonly thread: string;
  readonly answered: string | null;
  readonly kept: string | null;
  readonly lines: readonly FixLines[];
  readonly problems: readonly string[];
  readonly accepts: readonly FixVerdict[];
}

const DROPPED = /^Dropped (.+):(\d+)(?:-(\d+))? \((new|old)\)/;

/** The answer's own lines: the kept ones and the dropped ones the problems name. */
const linesOf = (call: Kept): FixLines[] => [
  ...call.lines,
  ...call.problems.flatMap((problem) => {
    const match = DROPPED.exec(problem);
    if (match === null) return [];
    const [, path = "", start = "0", end, side] = match;
    return [
      {
        path,
        side: side === "old" ? ("old" as const) : ("new" as const),
        startLine: Number(start),
        line: Number(end ?? start),
      },
    ];
  }),
];

const rounds = new Map<string, PreparedRound>();
const totals = {
  answers: 0,
  rightThen: 0,
  rightNow: 0,
  falseNow: 0,
  droppedThen: 0,
  droppedNow: 0,
  clippedNow: 0,
};
const changed: string[] = [];
for (const name of readdirSync(RESULTS).filter((one) =>
  prefixes.some((prefix) => one.startsWith(prefix)),
)) {
  const result = JSON.parse(readFileSync(new URL(name, RESULTS), "utf8")) as {
    size: string;
    calls: Kept[];
  };
  const head = SIZE_HEADS[result.size];
  if (head === undefined) continue;
  const round = rounds.get(head) ?? prepareRound(repo, head);
  rounds.set(head, round);
  for (const call of result.calls) {
    const answered = FixVerdict.safeParse(call.answered);
    const one = round.threads.find((thread) => thread.spec.id === call.thread);
    if (!answered.success || one === undefined) continue;
    const checked = checkAnswer(
      { verdict: answered.data, reason: "replayed", lines: linesOf(call) },
      one.thread,
      round.delta,
      round.files,
    );
    totals.answers += 1;
    totals.rightThen += scoreFixCheck(FixVerdict.parse(call.kept), call.accepts).right ? 1 : 0;
    const now = scoreFixCheck(checked.verdict, call.accepts);
    totals.rightNow += now.right ? 1 : 0;
    totals.falseNow += now.falseAddressed ? 1 : 0;
    totals.droppedThen += call.problems.filter((problem) => DROPPED.test(problem)).length;
    totals.droppedNow += checked.problems.filter((problem) => problem.startsWith("Dropped")).length;
    totals.clippedNow += checked.notes.length;
    if (checked.verdict !== call.kept || call.problems.length > 0) {
      changed.push(
        `${name.slice(25, -5)} ${call.thread}: ${call.answered}, kept ${call.kept} with ${call.lines.length} ranges then; ` +
          `now ${checked.verdict} with ${checked.lines.map((l) => `${l.path}:${l.startLine}-${l.line}`).join(", ") || "none"}` +
          `${[...checked.problems, ...checked.notes].length > 0 ? ` (${[...checked.problems, ...checked.notes].join("; ")})` : ""}`,
      );
    }
  }
}
for (const line of changed) console.log(line);
console.log(JSON.stringify(totals));
