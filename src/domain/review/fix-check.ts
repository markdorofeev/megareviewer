import { z } from "zod";
import {
  type DefinitionCalls,
  type DiffLine,
  type FileChange,
  type Hunk,
  HunkId,
  type HunkPart,
  hunkIdOf,
  interdiff,
  isTestFile,
  type PartId,
} from "../diff/index.ts";
import { ModelCall, ModelUsage } from "./analysis.ts";
import type { SinceLastReview } from "./last-review.ts";
import { Sha, Timestamp } from "./primitives.ts";
import { type ReviewThread, ThreadId, threadLines } from "./thread.ts";

/**
 * What Claude says the commits since the last review did about a thread: *addressed*, *partly*,
 * *not-addressed*, *explained*, when the author argued that nothing needs changing and changed
 * nothing, or *unclear*.
 */
export const FixVerdict = z.enum(["addressed", "partly", "not-addressed", "explained", "unclear"]);
export type FixVerdict = z.infer<typeof FixVerdict>;

/** Lines a verdict rests on: a range of one file on one side of the head's diff. */
export const FixLines = z
  .object({
    path: z.string().min(1),
    side: z.enum(["new", "old"]),
    startLine: z.number().int().positive(),
    line: z.number().int().positive(),
    /**
     * The gone hunk the lines are in the place of: the head's lines where the push took back what
     * the reviewer saw, which Since your review shows as that hunk. Set by the server, never the model.
     */
    gone: HunkId.optional(),
  })
  .readonly()
  .refine((lines) => lines.startLine <= lines.line, "startLine is after line");
export type FixLines = z.infer<typeof FixLines>;

/** Claude's answer about one thread, as the adapter parsed it: before the server checks its lines. */
export const FixAnswer = z
  .object({
    verdict: FixVerdict,
    reason: z.string().min(1),
    lines: z.array(FixLines).readonly(),
  })
  .readonly();
export type FixAnswer = z.infer<typeof FixAnswer>;

export const FixCheckState = z.enum(["checking", "done", "failed"]);
export type FixCheckState = z.infer<typeof FixCheckState>;

/**
 * Claude's check of one thread against the commits since a last review. Evidence for the
 * reviewer, never a resolution: nothing resolves the thread or posts on the host from it.
 */
export const FixCheck = z
  .object({
    threadId: ThreadId,
    /** The head the last review was on: the checks of an older last review aren't shown. */
    lastReviewHead: Sha,
    state: FixCheckState,
    /** Null until it's done. */
    verdict: FixVerdict.nullable(),
    reason: z.string().nullable(),
    /** The lines it rests on, once the server kept only those in the delta or on the thread. */
    lines: z.array(FixLines).readonly(),
    /** Why it failed, in the reviewer's words; null unless it did. */
    error: z.string().nullable(),
    startedAt: Timestamp,
    endedAt: Timestamp.nullable(),
    /** Its model call, for Run details; null while it's checking and when it never reached one. */
    call: ModelCall.nullable(),
    usage: ModelUsage.nullable(),
  })
  .readonly();
export type FixCheck = z.infer<typeof FixCheck>;

/** What the code shows about a thread since the last review, without a model. */
export const CodeFacts = z
  .object({
    /** A changed or new hunk changed a line of the thread's, or of the definition they're in. */
    touched: z.boolean(),
    /** A test the delta adds or changes that calls that definition, with its file and definition. */
    tested: z
      .object({ path: z.string().min(1), definition: z.string() })
      .readonly()
      .nullable(),
  })
  .readonly();
export type CodeFacts = z.infer<typeof CodeFacts>;

/** What `codeFacts` reads of the analysis: its diff and the definitions the PR changes. */
export interface FactsGraph {
  readonly files: readonly FileChange[];
  readonly parts: readonly HunkPart[];
  readonly definitionCalls: readonly DefinitionCalls[];
}

/**
 * The threads the fix check is for: the ones the reviewer started, by their first comment, no
 * later than their last review. Someone else's thread, and one started since, isn't theirs to ask.
 */
export const threadsToCheck = (
  threads: readonly ReviewThread[],
  reviewerId: string | null,
  lastReviewAt: string,
): readonly ReviewThread[] => {
  if (reviewerId === null) return [];
  const before = Date.parse(lastReviewAt);
  return threads.filter((thread) => {
    const [first] = thread.comments;
    return first?.author.id === reviewerId && Date.parse(first.createdAt) <= before;
  });
};

interface Place {
  readonly path: string;
  readonly partId: PartId;
  /** Its number on the head's side, or null for a removed line. */
  readonly newLine: number | null;
  /** Its number on the base's side, or null for an added line. */
  readonly oldLine: number | null;
}

/** The part each line of the hunk is in: the hunk's own ID when it isn't split. */
const partAt = (hunk: Hunk, parts: readonly HunkPart[], index: number): PartId =>
  parts.find((part) => part.hunkId === hunk.id && part.start <= index && index < part.end)?.id ??
  hunk.id;

/**
 * The lines a changed or new hunk changed since the last review, each at the line of the head it's
 * on or beside: a new hunk's added and removed lines; a changed hunk's lines its interdiff adds or
 * removes. A removed line stands at the head's line after it, else before it.
 */
const changedSince = (
  hunk: Hunk,
  interdiff: readonly DiffLine[] | null,
  parts: readonly HunkPart[],
): Place[] => {
  const lines = interdiff ?? hunk.lines;
  const indexOf = new Map(
    hunk.lines.flatMap((line, index) =>
      line.kind === "del" || line.newLine === null ? [] : [[line.newLine, index] as const],
    ),
  );
  const places: Place[] = [];
  for (const [at, line] of lines.entries()) {
    if (line.kind === "context") continue;
    const beside =
      line.newLine ??
      lines.slice(at + 1).find((next) => next.newLine !== null)?.newLine ??
      lines.slice(0, at).findLast((before) => before.newLine !== null)?.newLine ??
      null;
    const ownIndex = interdiff === null ? at : (indexOf.get(beside ?? 0) ?? 0);
    places.push({
      path: hunk.path,
      partId: partAt(hunk, parts, ownIndex),
      newLine: beside,
      // An interdiff's old numbers are the last review's, not the base's.
      oldLine: interdiff === null ? line.oldLine : null,
    });
  }
  return places;
};

/** The parts a thread's lines are on, in the PR's diff as it is. */
const threadParts = (
  thread: ReviewThread,
  files: readonly FileChange[],
  parts: readonly HunkPart[],
): Set<PartId> => {
  const range = threadLines(thread);
  const found = new Set<PartId>();
  if (range === null) return found;
  const file = files.find((one) => one.path === thread.path);
  for (const hunk of file?.hunks ?? []) {
    for (const [index, line] of hunk.lines.entries()) {
      const number = thread.side === "new" ? line.newLine : line.oldLine;
      const onSide = thread.side === "new" ? line.kind !== "del" : line.kind !== "add";
      if (onSide && number !== null && number >= range.start && number <= range.end) {
        found.add(partAt(hunk, parts, index));
      }
    }
  }
  return found;
};

/**
 * What the code shows about a thread since the last review. *Touched* when a changed or new hunk
 * changed a line in the thread's lines, or in a definition those lines are in; *tested* when a
 * test the delta adds or changes calls such a definition, by a definition call. Pure, and never
 * stored: it's computed with the delta.
 */
export const codeFacts = (
  thread: ReviewThread,
  delta: SinceLastReview,
  graph: FactsGraph,
): CodeFacts => {
  const hunks = new Map(
    graph.files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const moved = delta.hunks.filter((one) => one.class !== "seen");
  const movedIds = new Set<HunkId>(moved.map((one) => one.hunkId));
  const changed = moved.flatMap(({ hunkId, interdiff }) => {
    const hunk = hunks.get(hunkId);
    return hunk === undefined ? [] : changedSince(hunk, interdiff, graph.parts);
  });

  const range = threadLines(thread);
  const onLines =
    range !== null &&
    changed.some((place) => {
      if (place.path !== thread.path) return false;
      const number = thread.side === "new" ? place.newLine : place.oldLine;
      return number !== null && number >= range.start && number <= range.end;
    });

  const own = threadParts(thread, graph.files, graph.parts);
  const definitions = graph.definitionCalls.flatMap((definition, index) =>
    definition.name !== "" && definition.partIds.some((id) => own.has(id)) ? [index] : [],
  );
  const inDefinition = new Set(
    definitions.flatMap((at) => graph.definitionCalls[at]?.partIds ?? []),
  );
  const touched =
    onLines ||
    changed.some((place) => place.path === thread.path && inDefinition.has(place.partId));

  const pathOf = (partId: PartId) => hunks.get(hunkIdOf(partId))?.path ?? null;
  const tester = graph.definitionCalls.find(
    (definition) =>
      definition.calls.some((callee) => definitions.includes(callee)) &&
      definition.partIds.some((id) => {
        const path = pathOf(id);
        return path !== null && isTestFile(path) && movedIds.has(hunkIdOf(id));
      }),
  );
  const testPath = tester?.partIds.map(pathOf).find((path) => path !== null && isTestFile(path));
  return {
    touched,
    tested:
      tester === undefined || testPath === undefined || testPath === null
        ? null
        : { path: testPath, definition: tester.name },
  };
};

/**
 * A thread's lines as the last review had them, for the check to read against the head: unchanged
 * on a seen hunk and on the base's side; on a changed hunk, the lines its interdiff shows the
 * reviewer saw there, with those it removed beside them. Null when they can't be told: the diff no
 * longer places the thread, its hunk is new, or its lines are all new.
 */
export const linesThen = (
  thread: ReviewThread,
  delta: SinceLastReview,
  files: readonly FileChange[],
): readonly string[] | null => {
  const range = threadLines(thread);
  if (range === null) return null;
  const inRange = (number: number | null) =>
    number !== null && number >= range.start && number <= range.end;
  const onSide = (line: DiffLine) =>
    thread.side === "new"
      ? line.kind !== "del" && inRange(line.newLine)
      : line.kind !== "add" && inRange(line.oldLine);
  const hunk = files
    .find((file) => file.path === thread.path)
    ?.hunks.find((one) => one.lines.some(onSide));
  if (hunk === undefined) return null;
  const since = delta.hunks.find((one) => one.hunkId === hunk.id);
  const now = hunk.lines.filter(onSide).map((line) => line.text);
  if (thread.side === "old" || since === undefined || since.class === "seen") return now;
  if (since.class === "new" || since.interdiff === null) return null;
  const lines = since.interdiff;
  const first = lines.findIndex((line) => line.kind !== "del" && inRange(line.newLine));
  const last = lines.findLastIndex((line) => line.kind !== "del" && inRange(line.newLine));
  if (first === -1) return null;
  let from = first;
  while (from > 0 && lines[from - 1]?.kind === "del") from -= 1;
  let to = last;
  while (to < lines.length - 1 && lines[to + 1]?.kind === "del") to += 1;
  const then = lines
    .slice(from, to + 1)
    .filter((line) => line.kind !== "add")
    .map((line) => line.text);
  return then.length === 0 ? null : then;
};

/**
 * A hunk of the last review that's gone, as the check reads it: what the reviewer saw there, as
 * "-" lines with the last review's numbers, against the head's lines in its place now, as "+" and
 * context lines with the head's numbers. A fix that puts the base's code back leaves no hunk, so
 * this is where the model and the line check see it.
 */
export interface GoneSince {
  readonly hunk: Hunk;
  readonly lines: readonly DiffLine[];
}

/** A base line's number at the head, by the PR's diff of its file now: unchanged lines only. */
const headLineOf = (line: number, file: FileChange | undefined): number =>
  line +
  (file?.hunks ?? [])
    .filter((hunk) => hunk.oldStart + Math.max(hunk.oldLines, 1) - 1 < line)
    .reduce((sum, hunk) => sum + hunk.newLines - hunk.oldLines, 0);

/**
 * A gone hunk read against the head: the base's lines it covered, where the PR's diff now puts them
 * at the head, read from the head's content of its file; none when the file isn't at the head.
 */
export const goneSince = (
  hunk: Hunk,
  file: FileChange | undefined,
  headContent: string | null,
): GoneSince => {
  const lines = headContent?.split("\n") ?? [];
  if (lines.at(-1) === "") lines.pop();
  const from = headLineOf(hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart, file);
  const head: Hunk = {
    ...hunk,
    newStart: from,
    lines: lines.slice(from - 1, from - 1 + hunk.oldLines).map((text, at) => ({
      kind: "context",
      oldLine: from + at,
      newLine: from + at,
      text,
      noNewlineAtEnd: false,
    })),
  };
  return { hunk, lines: interdiff(head, [hunk]) };
};

/**
 * Where an outdated thread was written: its first comment's commit and the line on it, which
 * GitHub keeps on every thread; null on the base's side, or where the host keeps no commit, as
 * Bitbucket doesn't.
 */
export const writtenAt = (
  thread: ReviewThread,
): { readonly sha: Sha; readonly start: number; readonly end: number } | null => {
  const sha = thread.comments[0]?.originalCommit ?? null;
  const end = thread.originalLine;
  return thread.side !== "new" || sha === null || end === null
    ? null
    : { sha, start: thread.originalStartLine ?? end, end };
};

/**
 * The lines a thread was written on, its whole range, from its file at that commit; null when
 * they aren't all there.
 */
export const writtenLines = (
  thread: ReviewThread,
  contentWhenWritten: string | null,
): readonly string[] | null => {
  const at = writtenAt(thread);
  const lines = contentWhenWritten?.split("\n");
  if (at === null || lines === undefined || at.end > lines.length) return null;
  const range = lines.slice(at.start - 1, at.end);
  return range.length === at.end - at.start + 1 ? range : null;
};

/** A verdict once its lines are checked: what's kept, and what was clipped or dropped and why. */
export interface CheckedAnswer {
  readonly verdict: FixVerdict;
  readonly reason: string;
  readonly lines: readonly FixLines[];
  /** For the call's record: each line range dropped, and an addressed made unclear. */
  readonly problems: readonly string[];
  /**
   * For the call's record, as information: each range clipped to the lines it may rest on, which
   * is the server reading an answer, not the model getting something wrong.
   */
  readonly notes: readonly string[];
}

const named = (lines: FixLines): string =>
  `${lines.path}:${lines.startLine === lines.line ? lines.line : `${lines.startLine}-${lines.line}`} (${lines.side})`;

/**
 * Lines a citation may rest on, by file and side, `${side} ${path}`, each with the gone hunk it's
 * in the place of, or null for the PR's own hunks and the thread's lines.
 */
type Allowed = Map<string, Map<number, HunkId | null>>;

const allow = (
  allowed: Allowed,
  path: string,
  side: "new" | "old",
  from: number,
  to = from,
  gone: HunkId | null = null,
) => {
  const key = `${side} ${path}`;
  const lines = allowed.get(key) ?? new Map<number, HunkId | null>();
  // A line of the PR's own hunks stays theirs: a gone hunk only adds lines.
  for (let line = from; line <= to; line += 1) if (!lines.has(line)) lines.set(line, gone);
  allowed.set(key, lines);
};

/**
 * A cited range as its overlap with the allowed lines: the runs of it that are allowed, in order,
 * split where they pass from a gone hunk's lines to others, each marked with its gone hunk.
 */
const clip = (lines: FixLines, allowed: Allowed): FixLines[] => {
  const ok = allowed.get(`${lines.side} ${lines.path}`);
  if (ok === undefined) return [];
  const last = Math.min(lines.line, Math.max(...ok.keys()));
  const { gone: _, ...cited } = lines;
  const pieces: FixLines[] = [];
  let start: number | null = null;
  let owner: HunkId | null = null;
  const close = (end: number) => {
    if (start === null) return;
    pieces.push({
      ...cited,
      startLine: start,
      line: end,
      ...(owner === null ? {} : { gone: owner }),
    });
    start = null;
  };
  for (let line = lines.startLine; line <= last; line += 1) {
    const here = ok.get(line);
    if (here === undefined) close(line - 1);
    else if (start !== null && here !== owner) {
      close(line - 1);
      start = line;
      owner = here;
    } else if (start === null) {
      start = line;
      owner = here;
    }
  }
  close(last);
  return pieces;
};

/**
 * Keeps the lines a verdict cites as their overlap with the lines it may rest on, in pieces where a
 * range spans gaps; a range that overlaps nothing is dropped. Each clip and drop is said.
 *
 * *Addressed* and *partly* say something changed, so they rest on the lines the changes since the
 * last review added or removed, a removed line at the head's line beside it. The others rest on the
 * changed and new hunks' whole ranges, on either side, under a renamed file's old name too, and the
 * thread's own lines at the head. An *addressed* left with no line rests on nothing the server can
 * show, so it's *unclear*: a false addressed hides an open problem.
 */
export const checkAnswer = (
  answer: FixAnswer,
  thread: ReviewThread,
  delta: SinceLastReview,
  files: readonly FileChange[],
  /** The delta's gone hunks read against the head: their head lines count as a changed hunk's. */
  gone: readonly GoneSince[] = [],
): CheckedAnswer => {
  const moved = new Map(
    delta.hunks.flatMap((one) => (one.class === "seen" ? [] : [[one.hunkId, one] as const])),
  );
  const changes = answer.verdict === "addressed" || answer.verdict === "partly";
  const allowed: Allowed = new Map();
  for (const file of files) {
    const oldPaths = [...new Set([file.oldPath ?? file.path, file.path])];
    for (const hunk of file.hunks) {
      const since = moved.get(hunk.id);
      if (since === undefined) continue;
      if (changes) {
        for (const place of changedSince(hunk, since.interdiff, [])) {
          if (place.newLine !== null) allow(allowed, hunk.path, "new", place.newLine);
          if (place.oldLine !== null) {
            for (const path of oldPaths) allow(allowed, path, "old", place.oldLine);
          }
        }
        // A hunk that only deletes, a deleted file's, changed every base line it has: its
        // interdiff's numbers are the last review's, so its own lines say which.
        if (hunk.newLines === 0) {
          for (const line of hunk.lines) {
            if (line.kind === "del" && line.oldLine !== null) {
              for (const path of oldPaths) allow(allowed, path, "old", line.oldLine);
            }
          }
        }
        continue;
      }
      if (hunk.newLines > 0) {
        allow(allowed, hunk.path, "new", hunk.newStart, hunk.newStart + hunk.newLines - 1);
      }
      if (hunk.oldLines > 0) {
        for (const path of oldPaths) {
          allow(allowed, path, "old", hunk.oldStart, hunk.oldStart + hunk.oldLines - 1);
        }
      }
    }
  }
  const own = threadLines(thread);
  if (own !== null && !changes) allow(allowed, thread.path, thread.side, own.start, own.end);
  for (const { hunk, lines } of gone) {
    const heads = changes
      ? changedSince(hunk, lines, []).map((place) => place.newLine)
      : lines.map((line) => (line.kind === "del" ? null : line.newLine));
    for (const line of heads)
      if (line !== null) allow(allowed, hunk.path, "new", line, line, hunk.id);
  }

  const outside = changes
    ? "outside the lines the changes since the last review added or removed"
    : "not in the changes since the last review";
  const kept: FixLines[] = [];
  const problems: string[] = [];
  const notes: string[] = [];
  for (const lines of answer.lines) {
    const pieces = clip(lines, allowed);
    kept.push(...pieces);
    if (pieces.length === 0) problems.push(`Dropped ${named(lines)}: ${outside}`);
    else if (
      pieces.length > 1 ||
      pieces[0]?.startLine !== lines.startLine ||
      pieces[0]?.line !== lines.line
    ) {
      notes.push(
        `Clipped ${named(lines)} to ${pieces.map(named).join(", ")}: the rest is ${outside}`,
      );
    }
  }
  if (answer.verdict === "addressed" && kept.length === 0) {
    problems.push("Addressed with no line in the changes since the last review: made unclear");
    return { verdict: "unclear", reason: answer.reason, lines: kept, problems, notes };
  }
  return { verdict: answer.verdict, reason: answer.reason, lines: kept, problems, notes };
};
