// Turns a labeled thread and a clone into what the server would send: the PR's diff at the last
// review and now, the delta between them, the thread as the host would give it, and the round's
// shared input, through the server's own builders (`sinceLastReview`, `planFixChecks`,
// `checkedThread`). Adapted from the real-prs session's load.ts; the diff takes the flags of the
// server's own `git diff` (src/adapters/git/checkout-diffs.ts), two-dot from the MR's base, since
// the clones are shallow and the base GitLab gives is already the merge base.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { z } from "zod";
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
import { LabeledThread } from "./schema.ts";

export const CLONES: Readonly<Record<string, string>> = {
  "gitlab-org/gitlab": "/home/user/data-rs/gitlab.git",
  "gitlab-org/gitlab-vscode-extension": "/home/user/data-rs/gitlab-vscode-extension.git",
  "gitlab-org/editor-extensions/gitlab-lsp": "/home/user/data-rs/gitlab-lsp.git",
  "gitlab-org/cli": "/home/user/data-rs/cli.git",
};

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

const diffOf = (dir: string, from: string, to: string): FileChange[] => {
  const text = git(
    dir,
    "-c",
    "core.quotePath=true",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-relative",
    "--find-renames",
    "--unified=3",
    "--diff-algorithm=myers",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    from,
    to,
    "--",
  );
  const files = parseUnifiedDiff(text);
  if (!files.ok) throw new Error(`Bad diff ${from}..${to} at line ${files.error.line}`);
  return files.value;
};

interface ZeroContextHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
}

const zeroContextHunks = (diff: string): ZeroContextHunk[] =>
  [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((match) => ({
    oldStart: Number(match[1]),
    oldLines: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newLines: match[4] === undefined ? 1 : Number(match[4]),
  }));

/** Where a line of `from` is in `to`, or null when the diff between them changed it. */
export const placeLine = (
  dir: string,
  from: string,
  to: string,
  path: string,
  line: number,
): number | null => {
  let shift = 0;
  for (const hunk of zeroContextHunks(git(dir, "diff", "-U0", from, to, "--", path))) {
    const first = hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart;
    const last = hunk.oldStart + hunk.oldLines - 1;
    if (hunk.oldLines > 0 && first <= line && line <= last) return null;
    if (first <= line) shift += hunk.newLines - hunk.oldLines;
  }
  return line + shift;
};

export const loadThreads = (file = "./threads.json") =>
  z.array(LabeledThread).parse(JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")));

const allLabels = () => loadThreads("./labels.json");

interface SavedMr {
  readonly title: string;
  readonly description: string | null;
}
const mrOf = (thread: LabeledThread): SavedMr => {
  const slug = thread.name.slice(0, thread.name.indexOf("/"));
  const [project, iid] = slug.split("!");
  return JSON.parse(
    readFileSync(new URL(`./gitlab/${project}-${iid}.json`, import.meta.url), "utf8"),
  ) as SavedMr;
};

export interface PreparedThread {
  readonly thread: LabeledThread;
  readonly files: readonly FileChange[];
  readonly delta: SinceLastReview | null;
  readonly reviewThread: ReviewThread;
  readonly input: FixCheckInput | null;
  /** The delta's gone hunks read against the head, for the line check. */
  readonly gone: readonly GoneSince[];
  readonly checked: CheckedThread;
  /** The round's key: one reviewer, one MR, one last review and head. */
  readonly round: string;
  readonly outdated: boolean;
  readonly prLines: number;
  readonly sinceLines: number;
  readonly leftOut: readonly string[];
  /** Why it can't run as the server would, if it can't. */
  readonly problem: string | null;
}

const changed = (lines: readonly { kind: string }[]) =>
  lines.filter((line) => line.kind !== "context").length;

const roundOf = (one: LabeledThread) =>
  `${one.project}!${one.iid} ${one.reviewer} ${one.reviewed} ${one.now}`;

export const prepareThreads = (threads: readonly LabeledThread[]): PreparedThread[] => {
  const labels = allLabels();
  const diffs = new Map<string, FileChange[]>();
  const diffCached = (dir: string, from: string, to: string) => {
    const key = `${dir} ${from} ${to}`;
    const known = diffs.get(key);
    if (known !== undefined) return known;
    const made = diffOf(dir, from, to);
    diffs.set(key, made);
    return made;
  };
  const inputs = new Map<string, { input: FixCheckInput; gone: readonly GoneSince[] }>();

  return threads.map((thread, index) => {
    const dir = CLONES[thread.project];
    if (dir === undefined) throw new Error(`No clone of ${thread.project}`);
    const mr = mrOf(thread);
    const then = diffCached(dir, thread.baseThen, thread.reviewed);
    const files = diffCached(dir, thread.baseNow, thread.now);
    const delta = sinceLastReview(
      { headSha: thread.reviewed, at: "2026-12-01T10:00:00Z", source: "host" },
      then,
      files,
    );
    const lineThen = thread.lineAtNow
      ? placeLine(dir, thread.now, thread.reviewed, thread.path, thread.lineThen)
      : thread.lineThen;
    const lineNow =
      lineThen === null ? null : placeLine(dir, thread.reviewed, thread.now, thread.path, lineThen);
    const reviewerId = `reviewer:${thread.reviewer}`;
    const reviewThread: ReviewThread = {
      id: `T${index + 1}`,
      path: thread.path,
      side: "new",
      line: lineNow,
      startLine: null,
      originalLine: lineThen,
      resolved: false,
      resolvedBy: null,
      outdated: lineNow === null,
      can: { reply: true, resolve: true },
      comments: thread.comments.map((comment, at) => ({
        id: `T${index + 1}C${at + 1}`,
        author: comment.reviewer
          ? { id: reviewerId, name: comment.name }
          : { id: `author:${comment.name}`, name: comment.name },
        body: comment.body,
        createdAt: `2026-11-30T${String(10 + at).padStart(2, "0")}:00:00Z`,
        originalCommit: thread.reviewed,
      })),
    };
    const round = roundOf(thread);
    let whole = inputs.get(round);
    if (whole === undefined && delta !== null) {
      // The server's input holds the files of every thread of the reviewer's on the MR, labeled or not.
      const paths = [
        ...new Set(
          labels
            .filter((one) => roundOf(one) === round)
            .map((one) => one.path)
            .concat(thread.path),
        ),
      ];
      const contentAt = (path: string): string | null => {
        try {
          return git(dir, "show", `${thread.now}:${path}`);
        } catch {
          return null;
        }
      };
      const read = [...new Set([...paths, ...delta.gone.map((hunk) => hunk.path)])];
      whole = fixCheckInputOf(
        { title: mr.title, description: mr.description ?? "" },
        files,
        delta,
        paths,
        new Map(read.map((path) => [path, contentAt(path)])),
      );
      inputs.set(round, whole);
    }
    const written = writtenLines(
      reviewThread,
      (() => {
        try {
          return git(dir, "show", `${thread.reviewed}:${thread.path}`);
        } catch {
          return null;
        }
      })(),
    );
    const input =
      whole === undefined || delta === null
        ? null
        : inputOfPlan(
            plannedOnClaudeCode(whole.input, [
              checkedThread(reviewThread, delta, { files }, reviewerId, written),
            ])[0],
          );
    const problem =
      delta === null
        ? "nothing changed since the review"
        : lineThen === null
          ? "its line at the reviewed head can't be found"
          : input === null
            ? "the changes since the review are too large (CHANGES_TOO_LARGE)"
            : null;
    const fitted = input ?? null;
    return {
      thread,
      files,
      delta,
      reviewThread,
      input: fitted,
      gone: whole?.gone ?? [],
      checked: checkedThread(
        reviewThread,
        delta ?? {
          lastReview: { headSha: thread.reviewed, at: "2026-12-01T10:00:00Z", source: "host" },
          hunks: [],
          gone: [],
        },
        { files },
        reviewerId,
        written,
      ),
      round,
      outdated: lineNow === null,
      prLines: files.reduce(
        (sum, file) => sum + file.hunks.reduce((n, hunk) => n + changed(hunk.lines), 0),
        0,
      ),
      sinceLines:
        fitted === null
          ? 0
          : fitted.hunks.reduce(
              (sum, { hunk, interdiff }) => sum + changed(interdiff ?? hunk.lines),
              0,
            ),
      leftOut:
        fitted === null
          ? []
          : fitted.files.flatMap((file) =>
              file.leftOut === null ? [] : [`${file.path} (${file.leftOut})`],
            ),
      problem,
    };
  });
};
