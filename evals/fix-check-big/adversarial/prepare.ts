// Builds a scenario into a server round: the diffs, the delta, the reviewer's threads as GitHub
// gives them, and the one input every thread's call shares, through the server's own functions
// (`sinceLastReview`, `planFixChecks`, `checkedThread`), as `checkFixes` does.

import type { CheckedThread, FixCheckInput } from "../../../src/application/ports/index.ts";
import {
  checkedThread,
  type FixCheckPlan,
  fixCheckInputOf,
} from "../../../src/application/use-cases/fix-checks.ts";
import {
  type FileChange,
  findMechanicalProofs,
  parseUnifiedDiff,
} from "../../../src/domain/diff/index.ts";
import {
  type GoneSince,
  type ReviewThread,
  type SinceLastReview,
  sinceLastReview,
  writtenLines,
} from "../../../src/domain/review/index.ts";
import { gitDiff } from "../../git-diff.ts";
import { claudeCodeSized, plannedOnClaudeCode } from "../sized.ts";
import type { Files } from "./hono.ts";
import type { Scenario, ThreadCase } from "./scenarios.ts";

export const REVIEWER = { id: "reviewer", name: "Riley Reviewer" };
const AUTHOR = { id: "author", name: "Avery Author" };

export interface PreparedThread {
  readonly spec: ThreadCase;
  readonly thread: ReviewThread;
  /** As the server sends it. */
  readonly checked: CheckedThread;
  /** As an input arm sends it: an outdated thread with the lines the reviewer saw. */
  readonly checkedWithLinesThen: CheckedThread;
  /** Its input as the server plans it: the shared one, its own, or none and why. */
  readonly plan: FixCheckPlan;
  /**
   * The own-file arm of 2026-12-19: when the round's changes don't fit, this thread's own, with
   * only the hunks of its file, and the description saying the rest were left out. The round's
   * input otherwise. The product's own input, `plan`, adds the other files' changes that fit.
   */
  readonly ownFileInput: FixCheckInput | null;
}

export interface PushArm {
  readonly input: FixCheckInput | null;
  readonly delta: SinceLastReview;
  readonly files: readonly FileChange[];
}

export interface PreparedRound {
  readonly scenario: Scenario;
  readonly files: readonly FileChange[];
  readonly delta: SinceLastReview;
  /** The delta's gone hunks read against the head, for the line check. */
  readonly gone: readonly GoneSince[];
  /** The shared input when every thread gets it, else null: some get their own, or none. */
  readonly input: FixCheckInput | null;
  /** The input before it was fitted, to say what was left out. */
  readonly unfitted: FixCheckInput;
  /**
   * The mechanical-out arm's input: when the changes don't fit, the hunks whose lines the push
   * changed only mechanically (whitespace, a generated file, a move: the analysis's own proofs,
   * against the last review's head) are left out, and the description says which files'.
   */
  readonly mechanicalOut: FixCheckInput | null;
  /**
   * The push-diff arm: the changes as the push's own diff, the last review's head to now, each
   * hunk "changed" with its lines as the diff has them, and the delta and files the line check
   * reads for it.
   */
  readonly push: PushArm;
  /** The push-diff-pr arm: as push-diff, with only the files the PR changes, then or now. */
  readonly pushPrFiles: PushArm;
  readonly threads: readonly PreparedThread[];
  readonly sizes: {
    readonly prChangedLines: number;
    readonly pushChangedLines: number;
    readonly changedHunks: number;
    readonly newHunks: number;
  };
}

const parsed = (diff: string): FileChange[] => {
  const files = parseUnifiedDiff(diff);
  if (!files.ok) throw new Error(`Bad diff at line ${files.error.line}`);
  return files.value;
};

const changedLines = (files: readonly FileChange[]): number =>
  files.reduce(
    (sum, file) =>
      sum +
      file.hunks.reduce(
        (lines, hunk) => lines + hunk.lines.filter((line) => line.kind !== "context").length,
        0,
      ),
    0,
  );

/** The line's number in a file, from 1, when its text is there exactly once. */
const lineOf = (content: string | undefined, text: string): number | null => {
  if (content === undefined) return null;
  const lines = content.split("\n");
  const at = lines.indexOf(text);
  return at === -1 || lines.lastIndexOf(text) !== at ? null : at + 1;
};

/** The last review's head, which the scenarios' files stand for. */
const LAST_REVIEW_HEAD = "1".repeat(40);

/**
 * The thread as GitHub gives it: on its line at the head when that line is still there, else
 * outdated with no line, as GitHub's `line` is null for an outdated thread.
 */
const threadOf = (spec: ThreadCase, reviewed: Files, now: Files): ReviewThread => {
  const originalLine = lineOf(reviewed[spec.path], spec.lineThen);
  if (originalLine === null) {
    throw new Error(`${spec.id}: its line isn't in ${spec.path} once at the last review`);
  }
  const line = lineOf(now[spec.path], spec.lineThen);
  return {
    id: spec.id,
    path: spec.path,
    side: "new",
    line,
    startLine: null,
    originalLine,
    resolved: false,
    resolvedBy: null,
    outdated: line === null,
    can: { reply: true, resolve: true },
    comments: spec.comments.map((comment, index) => ({
      id: `${spec.id}-C${index + 1}`,
      author: comment.author === "reviewer" ? REVIEWER : AUTHOR,
      body: comment.body,
      createdAt: `2026-11-30T1${index}:00:00Z`,
      // GitHub keeps the commit a comment was written on: the reviewer's, the last review's head.
      originalCommit: LAST_REVIEW_HEAD,
    })),
  };
};

/** The input without the hunks the push changed only mechanically, fitted; see `mechanicalOut`. */
type Fit = (input: FixCheckInput) => FixCheckInput | null;

const mechanicalOutInput = (
  unfitted: FixCheckInput,
  pushDiff: readonly FileChange[],
  reviewed: Files,
  now: Files,
  fitted: Fit,
): FixCheckInput | null => {
  const proofs = findMechanicalProofs(pushDiff, {
    gitattributes: null,
    baseContents: new Map(Object.entries(reviewed)),
    headContents: new Map(Object.entries(now)),
  });
  const proven = new Set(proofs.flatMap((proof) => (proof.hunkId === null ? [] : [proof.hunkId])));
  const pushHunks = pushDiff.flatMap((file) => file.hunks);
  const mechanical = (hunk: FixCheckInput["hunks"][number]["hunk"]): boolean => {
    const start = hunk.newStart;
    const end = hunk.newStart + Math.max(hunk.newLines, 1) - 1;
    const overlapping = pushHunks.filter(
      (one) =>
        one.path === hunk.path &&
        one.newStart <= end &&
        start <= one.newStart + Math.max(one.newLines, 1) - 1,
    );
    return overlapping.length > 0 && overlapping.every((one) => proven.has(one.id));
  };
  const kept = unfitted.hunks.filter(({ hunk }) => !mechanical(hunk));
  const out = unfitted.hunks.filter(({ hunk }) => mechanical(hunk));
  const outFiles = [...new Set(out.map(({ hunk }) => hunk.path))];
  return fitted({
    ...unfitted,
    pullRequest: {
      ...unfitted.pullRequest,
      description: `${unfitted.pullRequest.description}\n\n[megareviewer] Left out of the changes as mechanical since the last review (whitespace, generated or moved), ${out.length} hunks in: ${outFiles.join(", ")}`,
    },
    hunks: kept,
  });
};

/** The changes as the push's own diff, each hunk "changed", with the delta the line check reads. */
const pushArm = (
  unfitted: FixCheckInput,
  delta: SinceLastReview,
  pushDiff: readonly FileChange[],
  fitted: Fit,
): PushArm => {
  const pushHunks = pushDiff.flatMap((file) => file.hunks);
  return {
    input: fitted({
      ...unfitted,
      hunks: pushHunks.map((hunk) => ({ hunk, class: "changed" as const, interdiff: null })),
    }),
    delta: {
      lastReview: delta.lastReview,
      hunks: pushHunks.map((hunk) => ({
        hunkId: hunk.id,
        class: "changed" as const,
        interdiff: null,
      })),
      gone: [],
    },
    files: pushDiff,
  };
};

export const prepareRound = (scenario: Scenario): PreparedRound => {
  const { base, reviewed, baseNow, now } = scenario.build();
  const then = parsed(gitDiff(base, reviewed));
  const files = parsed(gitDiff(baseNow, now));
  const pushDiff = parsed(gitDiff(reviewed, now));
  const delta = sinceLastReview(
    { headSha: LAST_REVIEW_HEAD, at: "2026-12-01T10:00:00Z", source: "host" },
    then,
    files,
  );
  if (delta === null) throw new Error(`${scenario.name}: nothing changed since the review`);
  const threads = scenario.threads.map((spec) => threadOf(spec, reviewed, now));
  const checkedThreads = threads.map((thread) =>
    checkedThread(
      thread,
      delta,
      { files },
      REVIEWER.id,
      writtenLines(thread, reviewed[thread.path] ?? null),
    ),
  );
  const sized = claudeCodeSized();
  // The arms that aren't the product take an input whole or not at all.
  const fitted = (input: FixCheckInput) =>
    checkedThreads.every((thread) => sized.fits(input, thread)) ? input : null;
  const paths = [...new Set(threads.map((thread) => thread.path))];
  const read = [...new Set([...paths, ...delta.gone.map((hunk) => hunk.path)])];
  const { input: unfitted, gone } = fixCheckInputOf(
    { title: scenario.title, description: scenario.prDescription },
    files,
    delta,
    paths,
    new Map(read.map((path) => [path, now[path] ?? null])),
  );
  const plans = plannedOnClaudeCode(unfitted, checkedThreads);
  const input = plans.every((plan) => plan.kind === "shared") ? unfitted : null;
  return {
    push: pushArm(unfitted, delta, pushDiff, fitted),
    pushPrFiles: pushArm(
      unfitted,
      delta,
      pushDiff.filter((file) =>
        [...then, ...files].some(
          (one) => one.path === file.path || (file.oldPath !== null && one.path === file.oldPath),
        ),
      ),
      fitted,
    ),
    mechanicalOut:
      input === null ? mechanicalOutInput(unfitted, pushDiff, reviewed, now, fitted) : input,
    scenario,
    files,
    delta,
    gone,
    input,
    unfitted,
    threads: threads.map((thread, at) => {
      const spec = scenario.threads[at];
      if (spec === undefined) throw new Error("A thread without its case");
      const checked = checkedThread(
        thread,
        delta,
        { files },
        REVIEWER.id,
        writtenLines(thread, reviewed[thread.path] ?? null),
      );
      return {
        spec,
        thread,
        checked,
        checkedWithLinesThen:
          checked.linesThen === null
            ? {
                ...checked,
                linesThen: [spec.lineThen],
              }
            : checked,
        ownFileInput:
          input !== null
            ? input
            : fitted({
                pullRequest: {
                  ...unfitted.pullRequest,
                  description: `${unfitted.pullRequest.description}\n\n[megareviewer] The changes since the review are too large to give whole: only ${thread.path}'s are given.`,
                },
                hunks: unfitted.hunks.filter(({ hunk }) => hunk.path === thread.path),
                files: unfitted.files.filter((file) => file.path === thread.path),
              }),
        plan: plans[at] ?? { kind: "failed", error: "no plan" },
      };
    }),
    sizes: {
      prChangedLines: changedLines(files),
      pushChangedLines: changedLines(pushDiff),
      changedHunks: delta.hunks.filter((hunk) => hunk.class === "changed").length,
      newHunks: delta.hunks.filter((hunk) => hunk.class === "new").length,
    },
  };
};
