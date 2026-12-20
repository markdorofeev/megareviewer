// Builds a round of the scale eval as the server would: the PR's diff at the last review and now
// from a clone, the delta, the threads, and the shared input through the server's own
// `planFixChecks`. The clone is data: it's only read with git, nothing in it runs.

import { execFileSync } from "node:child_process";
import type {
  CheckedThread,
  FixChecker,
  FixCheckInput,
} from "../../../src/application/ports/index.ts";
import {
  checkedThread,
  type FixCheckPlan,
  planFixChecks,
} from "../../../src/application/use-cases/fix-checks.ts";
import { type FileChange, parseUnifiedDiff } from "../../../src/domain/diff/index.ts";
import {
  type FixVerdict,
  type ReviewThread,
  type SinceLastReview,
  sinceLastReview,
} from "../../../src/domain/review/index.ts";
import { claudeCodeSized } from "../sized.ts";
import { BASE, REVIEWED, type ScaleThread, THREADS } from "./threads.ts";

export const REVIEWER = { id: "reviewer", name: "Riley Reviewer" };
const AUTHOR = { id: "author", name: "Avery Author" };

const git = (repo: string, ...args: string[]): string =>
  execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

const diffOf = (repo: string, from: string, to: string): FileChange[] => {
  const text = git(
    repo,
    "-c",
    "core.abbrev=7",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "-M",
    from,
    to,
  );
  const files = parseUnifiedDiff(text);
  if (!files.ok) throw new Error(`Bad diff ${from}..${to} at line ${files.error.line}`);
  return files.value;
};

export const fileAt = (repo: string, commit: string, path: string): string | null => {
  try {
    return git(repo, "show", `${commit}:${path}`);
  } catch {
    return null;
  }
};

/** Whether `ancestor` is in `commit`'s history. */
const isAncestor = (repo: string, ancestor: string, commit: string): boolean => {
  try {
    git(repo, "merge-base", "--is-ancestor", ancestor, commit);
    return true;
  } catch {
    return false;
  }
};

export interface PreparedThread {
  readonly spec: ScaleThread;
  readonly thread: ReviewThread;
  readonly checked: CheckedThread;
  readonly accepts: readonly FixVerdict[];
  readonly why: string;
  /** Its input as the server plans it: the shared one, its own, or none and why. */
  readonly plan: FixCheckPlan;
}

export interface PreparedRound {
  readonly head: string;
  readonly files: readonly FileChange[];
  readonly delta: SinceLastReview;
  /** The round's shared input, which a thread gets when the model holds it. */
  readonly whole: FixCheckInput;
  readonly threads: readonly PreparedThread[];
  readonly changedLines: number;
}

const threadOf = (spec: ScaleThread, content: string, index: number): ReviewThread => {
  const lines = content.split("\n");
  const at = spec.lineText
    .map((text) => lines.indexOf(text))
    .find((found, i) => found !== -1 && lines.lastIndexOf(spec.lineText[i] ?? "") === found);
  if (at === undefined) throw new Error(`${spec.id}: none of its lines is in the file once`);
  return {
    id: spec.id,
    path: spec.path,
    side: "new",
    line: at + 1,
    startLine: null,
    originalLine: null,
    resolved: false,
    resolvedBy: null,
    outdated: false,
    can: { reply: true, resolve: true },
    comments: spec.comments.map((comment, c) => ({
      id: `${index}-${c}`,
      author: comment.author === "reviewer" ? REVIEWER : AUTHOR,
      body: comment.body,
      createdAt: `2025-04-15T0${c}:00:00Z`,
      originalCommit: null,
    })),
  };
};

export const changedLinesOf = (repo: string, from: string, to: string): number => {
  const stat = git(repo, "diff", "--shortstat", from, to);
  const count = (word: string) => Number(stat.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  return count("insertion") + count("deletion");
};

/** The PR's words: what a squash of the stack would say. */
const pullRequestOf = (repo: string, head: string) => ({
  title: "Fixes and features from main since 4.7.5",
  description: git(repo, "log", "--first-parent", "--format=- %s", `${BASE}..${head}`),
});

export const prepareRound = (
  repo: string,
  head: string,
  sized: Pick<FixChecker, "fits"> = claudeCodeSized(),
): PreparedRound => {
  const then = diffOf(repo, BASE, REVIEWED);
  const files = diffOf(repo, BASE, head);
  const delta = sinceLastReview(
    { headSha: REVIEWED, at: "2025-04-15T12:00:00Z", source: "host" },
    then,
    files,
  );
  if (delta === null) throw new Error(`${head}: nothing changed since the review`);
  const hunks = new Map(
    files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const threads = THREADS.map((spec, index) => {
    const content = fileAt(repo, head, spec.path);
    if (content === null) throw new Error(`${spec.id}: ${spec.path} isn't at ${head}`);
    const thread = threadOf(spec, content, index);
    const later = spec.changesAt !== undefined && isAncestor(repo, spec.changesAt.commit, head);
    return {
      spec,
      thread,
      checked: checkedThread(thread, delta, { files }, REVIEWER.id),
      accepts: later && spec.changesAt ? spec.changesAt.accepts : spec.accepts,
      why: later && spec.changesAt ? spec.changesAt.why : spec.why,
    };
  });
  const paths = [...new Set(THREADS.map((spec) => spec.path))];
  const whole: FixCheckInput = {
    pullRequest: pullRequestOf(repo, head),
    hunks: delta.hunks.flatMap(({ hunkId, class: kind, interdiff }) => {
      const hunk = hunks.get(hunkId);
      return hunk === undefined || kind === "seen" ? [] : [{ hunk, class: kind, interdiff }];
    }),
    files: paths.map((path) => ({ path, content: fileAt(repo, head, path), leftOut: null })),
  };
  const plans = planFixChecks(
    whole,
    threads.map((one) => one.checked),
    sized,
  );
  return {
    head,
    files,
    delta,
    whole,
    threads: threads.map((one, at) => ({
      ...one,
      plan: plans[at] ?? { kind: "failed", error: "no plan" },
    })),
    changedLines: changedLinesOf(repo, REVIEWED, head),
  };
};
