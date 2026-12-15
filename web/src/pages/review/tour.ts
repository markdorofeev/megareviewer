import {
  type Hunk,
  type HunkId,
  type PartId,
  partsByHunk,
} from "../../../../src/domain/diff/index.ts";
import {
  type Analysis,
  hasModelRun,
  MIN_STEPS,
  type Point,
  type PointId,
  type PointLines,
  type StepId,
} from "../../../../src/domain/review/index.ts";

// The Understand layout's tour: everything it draws, from the analysis's steps and Claude's
// points. Only the steps' sentences and lines are the model's.

/** One excerpt of a step: the rows of its hunk from its first line to its last, both sides. */
export interface TourExcerpt {
  readonly key: string;
  readonly path: string;
  readonly hunkId: HunkId;
  /** The part holding its first row, under which a comment on it is kept. */
  readonly partId: PartId;
  readonly lines: PointLines;
  /** Its rows in the hunk, `end` past the last. */
  readonly start: number;
  readonly end: number;
}

export interface TourStep {
  readonly id: StepId;
  readonly number: number;
  /** Its name in the tour's list; its sentence where the model gave none. */
  readonly title: string;
  readonly sentence: string;
  readonly excerpts: readonly TourExcerpt[];
  /** Claude's points on its lines, a mismatch only on the first step it touches. */
  readonly points: readonly Point[];
}

export interface TourView {
  readonly steps: readonly TourStep[];
  /** Claude's findings no step shows. */
  readonly outside: readonly Point[];
}

/** The rows of `hunk` from `lines`' first to its last, on its side; null when it shows neither. */
export const rowsOf = (
  hunk: Hunk,
  lines: Pick<PointLines, "side" | "startLine" | "line">,
): { readonly start: number; readonly end: number } | null => {
  const numberAt = (at: number) => {
    const row = hunk.lines[at];
    return lines.side === "new" ? row?.newLine : row?.oldLine;
  };
  const indices = hunk.lines.flatMap((_, at) => {
    const number = numberAt(at);
    return number != null && number >= lines.startLine && number <= lines.line ? [at] : [];
  });
  const first = indices[0];
  const last = indices.at(-1);
  return first === undefined || last === undefined ? null : { start: first, end: last + 1 };
};

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  a.start < b.end && b.start < a.end;

/** The tour as Understand draws it, or null when the analysis has none to show. */
export const tourOf = (
  analysis: Pick<Analysis, "files" | "steps" | "parts">,
  points: readonly Point[],
): TourView | null => {
  if (analysis.steps === null || analysis.steps.length < MIN_STEPS) return null;
  const hunks = new Map(
    analysis.files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const fileOf = new Map(
    analysis.files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, file] as const)),
  );
  const byHunk = partsByHunk(analysis.parts);

  const placedMismatches = new Set<PointId>();
  const steps = analysis.steps.map((step, at): TourStep => {
    const excerpts = step.excerpts.flatMap((lines, n): TourExcerpt[] => {
      const hunk = hunks.get(lines.hunkId);
      const file = fileOf.get(lines.hunkId);
      const rows = hunk === undefined ? null : rowsOf(hunk, lines);
      if (hunk === undefined || file === undefined || rows === null) return [];
      const part =
        byHunk.get(hunk.id)?.find((one) => rows.start >= one.start && rows.start < one.end)?.id ??
        hunk.id;
      return [
        {
          key: `${step.id}:${n}`,
          path: file.path,
          hunkId: hunk.id,
          partId: part,
          lines,
          ...rows,
        },
      ];
    });
    const onIt = points.filter((point) => {
      if (point.guidance?.effect === "left-out" || point.lines === null) return false;
      if (placedMismatches.has(point.id)) return false;
      const { lines } = point;
      const hunk = hunks.get(lines.hunkId);
      const rows = hunk === undefined ? null : rowsOf(hunk, lines);
      return (
        rows !== null &&
        excerpts.some((excerpt) => excerpt.hunkId === lines.hunkId && overlaps(excerpt, rows))
      );
    });
    // A mismatch's lines are its whole hunk, so they don't say which of the hunk's steps shows it.
    for (const point of onIt) if (point.severity === null) placedMismatches.add(point.id);
    return {
      id: step.id,
      number: at + 1,
      title: step.title ?? step.sentence,
      sentence: step.sentence,
      excerpts,
      points: onIt,
    };
  });

  const chipped = new Set(steps.flatMap((step) => step.points.map((point) => point.id)));
  const outside = points.filter(
    (point) => point.guidance?.effect !== "left-out" && !chipped.has(point.id),
  );
  return { steps, outside };
};

/** Why Understand has no tour to show, for the line under the bar; null when it has one. */
export type NoTour =
  | { readonly kind: "no-review" }
  | { readonly kind: "without-tour" }
  | { readonly kind: "writing" }
  | { readonly kind: "too-small" }
  | { readonly kind: "failed"; readonly message: string };

export const noTourOf = (
  analysis: Pick<Analysis, "stages" | "steps" | "stepsError" | "usage" | "modelError" | "status">,
): NoTour | null => {
  const stage = analysis.stages.steps;
  if (stage === "running" || stage === "pending") return { kind: "writing" };
  if (stage === "failed") {
    return { kind: "failed", message: analysis.stepsError?.message ?? "The tour pass failed" };
  }
  if (stage === "done") {
    return (analysis.steps ?? []).length < MIN_STEPS ? { kind: "too-small" } : null;
  }
  return hasModelRun(analysis) ? { kind: "without-tour" } : { kind: "no-review" };
};
