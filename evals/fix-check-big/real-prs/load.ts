// Turns a clone and a series' three commits into what the server would send for each thread: the
// delta from the PR's diff at the last review and now, the thread as the host would give it, and
// the round's shared input, through the server's own builders (`sinceLastReview`,
// `planFixChecks`, `checkedThread`).

import { execFileSync } from "node:child_process";
import type { CheckedThread, FixCheckInput } from "../../../src/application/ports/index.ts";
import { checkedThread, fixCheckInputOf } from "../../../src/application/use-cases/fix-checks.ts";
import { type FileChange, parseUnifiedDiff } from "../../../src/domain/diff/index.ts";
import {
  type GoneSince,
  type ReviewThread,
  type SinceLastReview,
  sinceLastReview,
  writtenLines,
} from "../../../src/domain/review/index.ts";
import { inputOfPlan, plannedOnClaudeCode } from "../sized.ts";
import type { RealSeries, RealThread } from "./cases.ts";

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

const diffOf = (dir: string, from: string, to: string): FileChange[] => {
  const text = git(
    dir,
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

export interface ZeroContextHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
}

/** The hunks of a `git diff -U0`, by their headers. */
export const zeroContextHunks = (diff: string): ZeroContextHunk[] =>
  [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((match) => ({
    oldStart: Number(match[1]),
    oldLines: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newLines: match[4] === undefined ? 1 : Number(match[4]),
  }));

/**
 * Where a thread's lines at the last review are at the head now, as a host places a thread: moved
 * by the lines added and removed above it, or null, outdated, when the push changed one of them.
 */
export const placeThread = (
  hunks: readonly ZeroContextHunk[],
  start: number,
  end: number,
): { readonly start: number; readonly end: number } | null => {
  let shift = 0;
  for (const hunk of hunks) {
    // A pure addition sits after its oldStart line; anything else covers oldStart onwards.
    const first = hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart;
    const last = hunk.oldStart + hunk.oldLines - 1;
    if (hunk.oldLines > 0 && first <= end && start <= last) return null;
    if (first <= start) shift += hunk.newLines - hunk.oldLines;
  }
  return { start: start + shift, end: end + shift };
};

/** The cover letter of the series' v1, without its shortlog and diffstat: the PR's description. */
const coverLetter = (dir: string, series: string): string => {
  let message: string;
  try {
    message = git(dir, "cat-file", "-p", `refs/tags/${series}-v1`);
  } catch {
    return "";
  }
  const body = message.split("\n\n").slice(1).join("\n\n").split("\n");
  // The title is the PR's title; the description runs to the shortlog ("Name (3):").
  const end = body.findIndex((line, at) => at > 0 && /^\S.* \(\d+\):$/.test(line));
  return body
    .slice(1, end === -1 ? undefined : end)
    .join("\n")
    .trim();
};

export interface PreparedRealThread {
  readonly series: RealSeries;
  readonly thread: RealThread;
  readonly files: readonly FileChange[];
  readonly delta: SinceLastReview;
  readonly reviewThread: ReviewThread;
  readonly input: FixCheckInput | null;
  /** The delta's gone hunks read against the head, for the line check. */
  readonly gone: readonly GoneSince[];
  readonly checked: CheckedThread;
  /** The thread's lines at the head now; null when the push changed them (outdated). */
  readonly placed: { readonly start: number; readonly end: number } | null;
  /** The thread's lines at the reviewed head, which the host still knows when it's outdated. */
  readonly atReview: readonly string[];
}

export interface SeriesSize {
  readonly prLines: number;
  readonly prFiles: number;
  readonly sinceLines: number;
  readonly sinceHunks: number;
}

export interface PreparedRealSeries {
  readonly series: RealSeries;
  readonly size: SeriesSize;
  readonly threads: readonly PreparedRealThread[];
}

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

/** A series as the server would check its threads, one round per reviewer. */
export const prepareRealSeries = (dir: string, series: RealSeries): PreparedRealSeries => {
  const then = diffOf(dir, series.base, series.reviewed);
  const files = diffOf(dir, series.baseNow, series.now);
  const delta = sinceLastReview(
    { headSha: series.reviewed, at: "2026-12-01T10:00:00Z", source: "host" },
    then,
    files,
  );
  if (delta === null) throw new Error(`${series.slug}: nothing changed since the review`);
  const hunks = new Map(
    files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const sinceHunks = delta.hunks.flatMap(({ hunkId, class: kind, interdiff }) => {
    const hunk = hunks.get(hunkId);
    return hunk === undefined || kind === "seen" ? [] : [{ hunk, class: kind, interdiff }];
  });
  const description = series.description ?? coverLetter(dir, series.series);

  const reviewThreads = series.threads.map((thread, index) => {
    const linesThen = git(dir, "show", `${series.reviewed}:${thread.path}`).split("\n");
    const lineAt = linesThen[thread.lineThen - 1];
    if (lineAt !== thread.lineTextThen) {
      throw new Error(
        `${thread.name}: line ${thread.lineThen} at the last review is ${JSON.stringify(lineAt)}`,
      );
    }
    const placed = placeThread(
      zeroContextHunks(git(dir, "diff", "-U0", series.reviewed, series.now, "--", thread.path)),
      thread.startLineThen ?? thread.lineThen,
      thread.lineThen,
    );
    const reviewThread: ReviewThread = {
      id: `T${index + 1}`,
      path: thread.path,
      side: "new",
      line: placed?.end ?? null,
      startLine: placed === null || placed.start === placed.end ? null : placed.start,
      originalLine: thread.lineThen,
      originalStartLine: thread.startLineThen ?? null,
      resolved: false,
      resolvedBy: null,
      outdated: placed === null,
      can: { reply: true, resolve: true },
      comments: thread.comments.map((comment, at) => ({
        id: `T${index + 1}C${at + 1}`,
        author:
          comment.author === "reviewer"
            ? { id: `reviewer:${thread.reviewer}`, name: comment.name }
            : { id: `author:${comment.name}`, name: comment.name },
        body: comment.body,
        createdAt: `2026-11-30T${String(10 + at).padStart(2, "0")}:00:00Z`,
        originalCommit: series.reviewed,
      })),
    };
    const atReview = linesThen.slice(
      (thread.startLineThen ?? thread.lineThen) - 1,
      thread.lineThen,
    );
    return { thread, reviewThread, placed, atReview };
  });

  // The server's round is one reviewer's threads: its input holds their files, and no one else's.
  const contentOn = (commit: string, path: string): string | null => {
    try {
      return git(dir, "show", `${commit}:${path}`);
    } catch {
      return null;
    }
  };
  const contentAt = (path: string): string | null => contentOn(series.now, path);
  const inputs = new Map<string, { input: FixCheckInput; gone: readonly GoneSince[] }>();
  for (const reviewer of new Set(series.threads.map((thread) => thread.reviewer))) {
    const paths = [
      ...new Set(series.threads.filter((one) => one.reviewer === reviewer).map((one) => one.path)),
    ];
    const read = [...new Set([...paths, ...delta.gone.map((hunk) => hunk.path)])];
    inputs.set(
      reviewer,
      fixCheckInputOf(
        { title: series.title, description },
        files,
        delta,
        paths,
        new Map(read.map((path) => [path, contentAt(path)])),
      ),
    );
  }

  /** As the server reads it, its lines then from the commit its comment was written on. */
  const checkedOf = (reviewThread: ReviewThread, reviewer: string) =>
    checkedThread(
      reviewThread,
      delta,
      { files },
      `reviewer:${reviewer}`,
      writtenLines(reviewThread, contentOn(series.reviewed, reviewThread.path)),
    );
  return {
    series,
    size: {
      prLines: changedLines(files),
      prFiles: files.length,
      sinceLines: sinceHunks.reduce(
        (sum, { hunk, interdiff }) =>
          sum + (interdiff ?? hunk.lines).filter((line) => line.kind !== "context").length,
        0,
      ),
      sinceHunks: sinceHunks.length,
    },
    threads: reviewThreads.map(({ thread, reviewThread, placed, atReview }) => ({
      series,
      thread,
      files,
      delta,
      reviewThread,
      gone: inputs.get(thread.reviewer)?.gone ?? [],
      input: (() => {
        const whole = inputs.get(thread.reviewer)?.input;
        const checked = checkedOf(reviewThread, thread.reviewer);
        return whole === undefined ? null : inputOfPlan(plannedOnClaudeCode(whole, [checked])[0]);
      })(),
      checked: checkedOf(reviewThread, thread.reviewer),
      placed,
      atReview,
    })),
  };
};
