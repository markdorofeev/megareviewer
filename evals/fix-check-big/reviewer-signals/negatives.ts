// Builds real negatives from the addressed threads: node evals/fix-check-big/reviewer-signals/negatives.ts
// Reviewers rarely re-raise a thread a push failed to fix, so the set has no real *not addressed*
// one. Each addressed thread whose author named the fixing commit is checked at that commit's
// parent instead: the same thread, the reviewer's comment alone, and the head just before the fix.
// Nothing there fixes it yet, so it must not come back addressed. A thread is left out when its
// fix is the first commit after the review (nothing would have changed), when the history between
// isn't straight from the reviewed head (a rebase would bring other changes), or when the fixing
// commit can't be found. The clones need the history: the script fetches it, blobless.

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { CLONES, loadThreads, placeLine } from "./prepare.ts";
import type { LabeledThread } from "./schema.ts";

const git = (dir: string, ...args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return null;
  }
};

const SHA = /\b[0-9a-f]{7,40}\b/g;

/**
 * A commit the author named, by its short SHA: from the clone, else from GitLab's public API, which
 * still has a commit a later force push left out of the merge request, fetched with its history.
 */
const resolve = (dir: string, project: string, short: string): string | null => {
  const local = git(dir, "rev-parse", "--verify", "--quiet", `${short}^{commit}`);
  if (local !== null) return local;
  const answer = execFileSync(
    "curl",
    [
      "-s",
      `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}/repository/commits/${short}`,
    ],
    { encoding: "utf8" },
  );
  const id = /"id":"([0-9a-f]{40})"/.exec(answer)?.[1];
  if (id === undefined) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (git(dir, "fetch", "-q", "--filter=blob:none", "--depth=80", "origin", id) !== null) break;
  }
  return git(dir, "rev-parse", "--verify", "--quiet", `${id}^{commit}`);
};

const fetched = new Set<string>();
const negatives: LabeledThread[] = [];
const skipped: string[] = [];
for (const thread of loadThreads().filter((one) => one.label === "addressed")) {
  const dir = CLONES[thread.project];
  const reply = thread.comments.find((comment) => !comment.reviewer && SHA.test(comment.body));
  SHA.lastIndex = 0;
  if (dir === undefined || reply === undefined) continue;
  if (!fetched.has(`${dir} ${thread.now}`)) {
    // Blobless, the history back from the head now, enough for a merge request's pushes.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (
        git(dir, "fetch", "-q", "--filter=blob:none", "--depth=80", "origin", thread.now) !== null
      )
        break;
    }
    fetched.add(`${dir} ${thread.now}`);
  }
  const named = [...reply.body.matchAll(SHA)].map((match) => match[0]);
  const fix = named
    .map((sha) => resolve(dir, thread.project, sha))
    .find(
      (sha): sha is string =>
        sha !== null &&
        sha !== thread.reviewed &&
        git(dir, "merge-base", "--is-ancestor", thread.reviewed, sha) !== null,
    );
  const before = fix === undefined ? null : git(dir, "rev-parse", `${fix}^`);
  if (fix === undefined || before === null) {
    skipped.push(`${thread.name}: the fixing commit isn't found between the review and now`);
    continue;
  }
  if (before === thread.reviewed) {
    skipped.push(`${thread.name}: the fix is the first commit after the review`);
    continue;
  }
  // Where the reviewer wrote it, at the reviewed head: a line the label read at the head now is
  // carried back first, as prepare does.
  const lineThen = thread.lineAtNow
    ? placeLine(dir, thread.now, thread.reviewed, thread.path, thread.lineThen)
    : thread.lineThen;
  if (lineThen === null) {
    skipped.push(`${thread.name}: its line at the reviewed head can't be found`);
    continue;
  }
  negatives.push({
    ...thread,
    lineThen,
    name: `${thread.name}~before-fix`,
    now: before,
    // No rebase between: the reviewed head is an ancestor, so the base is the review's.
    baseNow: thread.baseThen,
    lineAtNow: false,
    comments: thread.comments.slice(
      0,
      thread.comments.findIndex((comment) => !comment.reviewer),
    ),
    label: "not-addressed",
    signal: `checked at ${before.slice(0, 9)}, the parent of ${fix.slice(0, 9)}, which the author named as the fix`,
  });
}
writeFileSync(
  new URL("./negatives.json", import.meta.url),
  `${JSON.stringify(negatives, null, 2)}\n`,
);
console.log(`${negatives.length} negatives; skipped ${skipped.length}:\n${skipped.join("\n")}`);
