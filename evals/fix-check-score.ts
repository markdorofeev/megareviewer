// Builds a fix check case into what the server would send, and scores what it keeps.

import type { CheckedThread, FixCheckInput } from "../src/application/ports/index.ts";
import { checkedThread, fixCheckInputOf } from "../src/application/use-cases/fix-checks.ts";
import { type FileChange, parseUnifiedDiff } from "../src/domain/diff/index.ts";
import {
  type FixVerdict,
  type GoneSince,
  type ReviewThread,
  type SinceLastReview,
  sinceLastReview,
  writtenLines,
} from "../src/domain/review/index.ts";
import { inputOfPlan, plannedOnClaudeCode } from "./fix-check-big/sized.ts";
import type { FixCheckCase } from "./fix-check-cases.ts";
import { gitDiff } from "./git-diff.ts";

const REVIEWER = { id: "reviewer", name: "Riley Reviewer" };
const LAST_REVIEW_HEAD = "1".repeat(40);
const AUTHOR = { id: "author", name: "Avery Author" };

export interface PreparedFixCheck {
  readonly files: readonly FileChange[];
  readonly delta: SinceLastReview;
  /** The delta's gone hunks read against the head, for the line check. */
  readonly gone: readonly GoneSince[];
  readonly thread: ReviewThread;
  readonly input: FixCheckInput;
  readonly checked: CheckedThread;
}

const parsed = (diff: string): FileChange[] => {
  const files = parseUnifiedDiff(diff);
  if (!files.ok) throw new Error(`Bad diff at line ${files.error.line}`);
  return files.value;
};

/** The case as the server would have it: the delta, the thread, and the call's input. */
export const prepareFixCheck = (evalCase: FixCheckCase): PreparedFixCheck => {
  const then = parsed(gitDiff(evalCase.base, evalCase.reviewed));
  const files = parsed(gitDiff(evalCase.base, evalCase.now));
  const delta = sinceLastReview(
    { headSha: LAST_REVIEW_HEAD, at: "2026-12-01T10:00:00Z", source: "host" },
    then,
    files,
  );
  if (delta === null) throw new Error(`${evalCase.name}: nothing changed since the review`);
  const { outdated } = evalCase.thread;
  // An outdated thread is found where it was written, at the last review; a placed one, now.
  const placedIn = outdated === true ? evalCase.reviewed : evalCase.now;
  const lines = placedIn[evalCase.thread.path]?.split("\n") ?? [];
  const at = lines.indexOf(evalCase.thread.lineText);
  if (at === -1 || lines.lastIndexOf(evalCase.thread.lineText) !== at) {
    throw new Error(`${evalCase.name}: the thread's line isn't in its file once`);
  }
  const thread: ReviewThread = {
    id: "T1",
    path: evalCase.thread.path,
    side: "new",
    line: outdated === true ? null : at + 1,
    startLine: null,
    originalLine: at + 1,
    resolved: false,
    resolvedBy: null,
    outdated: outdated === true,
    can: { reply: true, resolve: true },
    comments: evalCase.thread.comments.map((comment, index) => ({
      id: `C${index + 1}`,
      author: comment.author === "reviewer" ? REVIEWER : AUTHOR,
      body: comment.body,
      createdAt: `2026-11-30T1${index}:00:00Z`,
      // GitHub keeps the commit a comment was written on: the last review's head.
      originalCommit: LAST_REVIEW_HEAD,
    })),
  };
  const checked = checkedThread(
    thread,
    delta,
    { files },
    REVIEWER.id,
    writtenLines(thread, evalCase.reviewed[thread.path] ?? null),
  );
  const read = [...new Set([thread.path, ...delta.gone.map((hunk) => hunk.path)])];
  const { input: whole, gone } = fixCheckInputOf(
    { title: evalCase.title, description: evalCase.prDescription },
    files,
    delta,
    [thread.path],
    new Map(read.map((path) => [path, evalCase.now[path] ?? null])),
  );
  const input = inputOfPlan(plannedOnClaudeCode(whole, [checked])[0]);
  if (input === null) throw new Error(`${evalCase.name}: too large`);
  return {
    files,
    delta,
    gone,
    thread,
    input,
    checked,
  };
};

export interface FixCheckScore {
  readonly right: boolean;
  /** Addressed where the label doesn't accept it: the one mistake the check can't make. */
  readonly falseAddressed: boolean;
}

export const scoreFixCheck = (
  verdict: FixVerdict,
  accepts: readonly FixVerdict[],
): FixCheckScore => ({
  right: accepts.includes(verdict),
  falseAddressed: verdict === "addressed" && !accepts.includes("addressed"),
});
