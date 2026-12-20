// Free: how large each head's input is, to choose the sizes. node evals/fix-check-big/scale/probe.ts <clone> [head...]
// Without heads, walks main's first-parent history after the last review, every tenth commit.

import { execFileSync } from "node:child_process";
import { claudeCodeFixCheckWindow, fixCheckTokens } from "../../../src/adapters/model/index.ts";
import { fixCheckPrefix } from "../../../src/adapters/model/shared/prompts/fix-check.ts";
import { prepareRound } from "./prepare.ts";
import { REVIEWED } from "./threads.ts";

/** Claude Code's estimate of the call on the shared input, as the server's checker counts it. */
const window = claudeCodeFixCheckWindow();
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

console.log("head      changed  hunks  prompt-chars  est-tokens  shared  own  failed");
for (const head of heads) {
  const round = prepareRound(repo, head);
  const [first] = round.threads;
  const count = (kind: string) => round.threads.filter((one) => one.plan.kind === kind).length;
  console.log(
    [
      head.slice(0, 8),
      String(round.changedLines).padStart(8),
      String(round.whole.hunks.length).padStart(6),
      String(fixCheckPrefix(round.whole).length).padStart(13),
      String(first === undefined ? 0 : fixCheckTokens(window, round.whole, first.checked)).padStart(
        11,
      ),
      String(count("shared")).padStart(7),
      String(count("own")).padStart(4),
      String(count("failed")).padStart(7),
    ].join(" "),
  );
}
