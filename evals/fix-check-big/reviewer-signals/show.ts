// Prints a thread for hand-checking its label: the comments, its lines at the reviewed head, and
// the push's diff of its file: node evals/fix-check-big/reviewer-signals/show.ts <name>...
import { execFileSync } from "node:child_process";
import { CLONES, loadThreads, prepareThreads } from "./prepare.ts";

const names = process.argv.slice(2);
const threads = loadThreads().filter((one) => names.includes(one.name));
for (const one of prepareThreads(threads)) {
  const dir = CLONES[one.thread.project] ?? "";
  const at = one.reviewThread.originalLine ?? 0;
  console.log(`\n===== ${one.thread.name} [${one.thread.label}] ${one.thread.signal}`);
  console.log(`${one.thread.path} line ${at} then, ${one.reviewThread.line ?? "outdated"} now`);
  for (const comment of one.thread.comments) {
    console.log(
      `--- ${comment.reviewer ? "REVIEWER" : "author"} ${comment.name}:\n${comment.body.slice(0, 1500)}`,
    );
  }
  const file = execFileSync(
    "git",
    ["-C", dir, "show", `${one.thread.reviewed}:${one.thread.path}`],
    { encoding: "utf8" },
  ).split("\n");
  console.log("--- then:");
  for (let n = Math.max(1, at - 6); n <= Math.min(file.length, at + 4); n += 1)
    console.log(`${n === at ? ">" : " "}${n} ${file[n - 1]}`);
  let diff = "";
  try {
    diff = execFileSync(
      "git",
      ["-C", dir, "diff", one.thread.reviewed, one.thread.now, "--", one.thread.path],
      { encoding: "utf8", maxBuffer: 1 << 28 },
    );
  } catch {}
  console.log(`--- diff since (${diff.split("\n").length} lines):\n${diff.slice(0, 5000)}`);
}
