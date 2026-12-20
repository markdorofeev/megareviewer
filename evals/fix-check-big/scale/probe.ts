// Free: how large each head's input is, to choose the sizes. node evals/fix-check-big/scale/probe.ts <clone> [head...]
// Without heads, walks main's first-parent history after the last review, every tenth commit.

import { execFileSync } from "node:child_process";
import { fixCheckPrefix } from "../../../src/adapters/model/shared/prompts/fix-check.ts";
import type { FixCheckInput } from "../../../src/application/ports/index.ts";
import { prepareRound } from "./prepare.ts";
import { REVIEWED } from "./threads.ts";

/** The budget's own measure, as `fitFixCheckInput` counts it (its `sizeOf` isn't exported). */
export const budgetSize = (input: FixCheckInput): number =>
  input.pullRequest.title.length +
  input.pullRequest.description.length +
  input.hunks.reduce(
    (sum, { hunk, interdiff }) =>
      sum + (interdiff ?? hunk.lines).reduce((lines, line) => lines + line.text.length + 12, 0),
    0,
  ) +
  input.files.reduce((sum, file) => sum + (file.content?.length ?? 0) + file.path.length, 0);

const [repo, ...given] = process.argv.slice(2);
if (repo === undefined) throw new Error("Usage: probe.ts <clone> [head...]");
const heads =
  given.length > 0
    ? given
    : execFileSync("git", ["rev-list", "--first-parent", "--reverse", `${REVIEWED}..origin/main`], {
        cwd: repo,
        encoding: "utf8",
      })
        .trim()
        .split("\n")
        .filter((_, i) => i % 10 === 9);

console.log("head      changed  hunks  budget-chars  changes-only  prompt-chars  fits  left-out");
for (const head of heads) {
  const round = prepareRound(repo, head);
  const changesOnly = budgetSize({ ...round.whole, files: [] });
  const left = round.input?.files.filter((file) => file.leftOut !== null).map((f) => f.path) ?? [];
  console.log(
    [
      head.slice(0, 8),
      String(round.changedLines).padStart(8),
      String(round.whole.hunks.length).padStart(6),
      String(budgetSize(round.whole)).padStart(13),
      String(changesOnly).padStart(13),
      String(fixCheckPrefix(round.input ?? round.whole).length).padStart(13),
      round.input === null ? "  no" : round.input === round.whole ? " yes" : "part",
      left.join(" "),
    ].join(" "),
  );
}
