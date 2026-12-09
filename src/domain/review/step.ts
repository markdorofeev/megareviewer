import { z } from "zod";
import type { Hunk, HunkId } from "../diff/index.ts";
import { DraftLines, linesOn, PointLines } from "./point-lines.ts";
import { hunkNamed, nearHunkId } from "./validation.ts";

/** "t1", "t2", … in tour order. */
export const StepId = z
  .string()
  .regex(/^t[1-9][0-9]*$/)
  .brand<"StepId">();
export type StepId = z.infer<typeof StepId>;

/** Fewer steps than this aren't a tour: the change is told in its brief. */
export const MIN_STEPS = 3;
export const MAX_STEPS = 7;

/**
 * A place on the page's tour: a short title, one sentence of what the change makes true, and the
 * lines that show it, in one place or two.
 */
export const Step = z
  .object({
    id: StepId,
    /** A few words naming it, for the tour's list; null on a step written before titles. */
    title: z.string().min(1).nullable().default(null),
    sentence: z.string().min(1),
    excerpts: z.array(PointLines).min(1).max(2).readonly(),
  })
  .readonly();
export type Step = z.infer<typeof Step>;

/**
 * A step as the model writes it, checked only for what the sent schema says; the server numbers
 * them, and checks the rest step by step.
 */
export const StepDraft = z
  .object({
    sentence: z.string(),
    // An answer recorded before titles has none.
    title: z.string().default(""),
    excerpts: z.array(DraftLines).readonly(),
  })
  .readonly();
export type StepDraft = z.infer<typeof StepDraft>;

/** What can be wrong with the steps the model wrote, by step and excerpt index. */
export type StepProblem =
  | {
      readonly kind: "unknown-hunk" | "mechanical" | "lines-outside";
      readonly step: number;
      readonly excerpt: number;
      /** As the model wrote it. */
      readonly hunkId: string;
    }
  /** Its two excerpts show some of the same lines. */
  | { readonly kind: "overlap"; readonly step: number }
  | { readonly kind: "too-many"; readonly step: number }
  | { readonly kind: "blank"; readonly step: number }
  /** None, or more than two. */
  | { readonly kind: "excerpts"; readonly step: number; readonly count: number };

export interface StepContext {
  readonly hunks: ReadonlyMap<HunkId, Hunk>;
  /** Hunks with a mechanical proof, which the model was sent as stats only. */
  readonly mechanical: ReadonlySet<HunkId>;
}

const excerptProblem = (
  excerpt: DraftLines,
  { hunks, mechanical }: StepContext,
): "unknown-hunk" | "mechanical" | "lines-outside" | null => {
  const hunk = hunkNamed(excerpt.hunkId, hunks);
  if (hunk === undefined) return "unknown-hunk";
  if (mechanical.has(hunk.id)) return "mechanical";
  return linesOn(excerpt, hunk) === null ? "lines-outside" : null;
};

/** The rows of its hunk an excerpt shows, from its first line to its last, as the page draws it. */
const rowsOf = (excerpt: DraftLines, hunk: Hunk): { start: number; end: number } | null => {
  const shown = hunk.lines.flatMap((line, index) => {
    const number = excerpt.side === "new" ? line.newLine : line.oldLine;
    return number !== null && number >= excerpt.startLine && number <= excerpt.line ? [index] : [];
  });
  const [first] = shown;
  const last = shown.at(-1);
  return first === undefined || last === undefined ? null : { start: first, end: last + 1 };
};

const overlap = ([first, second]: readonly DraftLines[], { hunks }: StepContext): boolean => {
  if (first === undefined || second === undefined || first.hunkId !== second.hunkId) return false;
  const hunk = hunkNamed(first.hunkId, hunks);
  const a = hunk === undefined ? null : rowsOf(first, hunk);
  const b = hunk === undefined ? null : rowsOf(second, hunk);
  return a !== null && b !== null && a.start < b.end && b.start < a.end;
};

/**
 * Every problem with the model's steps: a blank sentence, no excerpt or more than two, excerpts on
 * hunks it wasn't sent in full or on lines their hunk doesn't show, two excerpts of a step on the
 * same lines, and steps past the seventh. Their order is the model's, by what matters most, and
 * nothing checks it.
 */
export const validateSteps = (steps: readonly StepDraft[], context: StepContext): StepProblem[] => [
  ...steps.flatMap((step, index): StepProblem[] => {
    const blank: StepProblem[] =
      step.sentence.trim() === "" ? [{ kind: "blank", step: index }] : [];
    const count = step.excerpts.length;
    const counted: StepProblem[] =
      count === 0 || count > 2 ? [{ kind: "excerpts", step: index, count }] : [];
    const excerpts = step.excerpts.flatMap((excerpt, at): StepProblem[] => {
      const kind = excerptProblem(excerpt, context);
      return kind === null ? [] : [{ kind, step: index, excerpt: at, hunkId: excerpt.hunkId }];
    });
    return [
      ...blank,
      ...counted,
      ...excerpts,
      ...(overlap(step.excerpts, context) ? [{ kind: "overlap" as const, step: index }] : []),
    ];
  }),
  ...steps.slice(MAX_STEPS).map((_, at) => ({ kind: "too-many" as const, step: MAX_STEPS + at })),
];

/**
 * The steps kept after the retry, numbered: a bad excerpt is dropped, and so is a step left with
 * none, one with a blank sentence, the second of two excerpts on the same lines, excerpts past the
 * second, and every step past the seventh. A blank title is none, and keeps its step.
 */
export const keptSteps = (
  steps: readonly StepDraft[],
  problems: readonly StepProblem[],
  { hunks }: Pick<StepContext, "hunks">,
): Step[] => {
  const badExcerpt = (step: number, excerpt: number) =>
    problems.some(
      (problem) =>
        (problem.kind === "unknown-hunk" ||
          problem.kind === "mechanical" ||
          problem.kind === "lines-outside") &&
        problem.step === step &&
        problem.excerpt === excerpt,
    );
  const overlapping = (step: number) =>
    problems.some((problem) => problem.kind === "overlap" && problem.step === step);
  const blank = (step: number) =>
    problems.some((problem) => problem.kind === "blank" && problem.step === step);
  return steps
    .slice(0, MAX_STEPS)
    .flatMap((step, index) => {
      const excerpts = step.excerpts
        .flatMap((excerpt, at): PointLines[] => {
          const hunk = badExcerpt(index, at) ? undefined : hunkNamed(excerpt.hunkId, hunks);
          const lines = hunk === undefined ? null : linesOn(excerpt, hunk);
          return lines === null ? [] : [lines];
        })
        .slice(0, overlapping(index) ? 1 : 2);
      const title = step.title.trim() === "" ? null : step.title;
      return excerpts.length === 0 || blank(index)
        ? []
        : [{ title, sentence: step.sentence, excerpts }];
    })
    .map((step, index) => ({ ...step, id: StepId.parse(`t${index + 1}`) }));
};

/** An excerpt whose hunk reference the server read as the hunk it nearly names. */
export interface MendedExcerpt {
  readonly step: number;
  readonly excerpt: number;
  readonly from: string;
  readonly to: HunkId;
}

/**
 * The steps with each excerpt on no hunk of the analysis put on the one it nearly names, when
 * that hunk shows its lines (see `nearHunkId`).
 */
export const mendStepHunks = (
  steps: readonly StepDraft[],
  { hunks }: Pick<StepContext, "hunks">,
): { readonly steps: StepDraft[]; readonly mended: MendedExcerpt[] } => {
  const mended: MendedExcerpt[] = [];
  const mendedSteps = steps.map((step, index) => ({
    ...step,
    excerpts: step.excerpts.map((excerpt, at) => {
      if (hunkNamed(excerpt.hunkId, hunks) !== undefined) return excerpt;
      const to = nearHunkId(excerpt.hunkId, hunks.keys(), (id) => {
        const hunk = hunks.get(id);
        return hunk !== undefined && linesOn(excerpt, hunk) !== null;
      });
      if (to === null) return excerpt;
      mended.push({ step: index, excerpt: at, from: excerpt.hunkId, to });
      return { ...excerpt, hunkId: to };
    }),
  }));
  return { steps: mendedSteps, mended };
};
