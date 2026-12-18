import { z } from "zod";
import { carryPlace, type DiffPlace } from "./carry-lines.ts";
import { type DiffLine, type FileChange, type Hunk, HunkId } from "./types.ts";

/**
 * What a hunk is since the last review: *seen*, the lines the reviewer saw then; *changed*, some
 * of them and more or other ones; *new*, none of them.
 */
export const DeltaClass = z.enum(["seen", "changed", "new"]);
export type DeltaClass = z.infer<typeof DeltaClass>;

/** A hunk of the PR as it is, its class, and the last review's hunks its lines carry to. */
export const DeltaHunk = z
  .object({
    hunkId: HunkId,
    class: DeltaClass,
    against: z.array(HunkId).readonly(),
  })
  .readonly();
export type DeltaHunk = z.infer<typeof DeltaHunk>;

export interface Delta {
  /** Each hunk of the PR as it is, in diff order. */
  readonly hunks: readonly DeltaHunk[];
  /** The last review's hunks none of whose lines is in the PR now, in its diff order. */
  readonly gone: readonly Hunk[];
}

const isChange = (line: DiffLine): boolean => line.kind !== "context";

/** Where a line is on the side the diff shows it on: a removed line is on the base. */
const placeOf = (hunk: Hunk, line: DiffLine): DiffPlace | null => {
  const side = line.kind === "del" ? "old" : "new";
  const number = side === "old" ? line.oldLine : line.newLine;
  return number === null ? null : { path: hunk.path, side, line: number };
};

const hunksOf = (files: readonly FileChange[]): ReadonlyMap<HunkId, Hunk> =>
  new Map(files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)));

/**
 * The hunk of `to` a line of `hunk` carries to, and whether it lands on a line of its own kind
 * there: an added line on an added one, a removed line on a removed one. Null when it doesn't
 * carry.
 */
const carryLine = (
  hunk: Hunk,
  line: DiffLine,
  from: readonly FileChange[],
  to: readonly FileChange[],
  toHunks: ReadonlyMap<HunkId, Hunk>,
): { readonly hunkId: HunkId; readonly sameKind: boolean } | null => {
  const place = placeOf(hunk, line);
  const carried = place && carryPlace(place, from, to);
  if (!carried) return null;
  const target = toHunks.get(carried.hunkId);
  const landed = target?.lines.find((one) =>
    carried.side === "old"
      ? one.kind !== "add" && one.oldLine === carried.line
      : one.kind !== "del" && one.newLine === carried.line,
  );
  return {
    hunkId: carried.hunkId,
    sameKind: landed !== undefined && landed.kind === line.kind && landed.text === line.text,
  };
};

/**
 * A hunk's changes, each run of changed lines with the line just above and below it in the hunk.
 * Two hunks the reviewer would read as the same change have the same shape: the same lines
 * changed, between the same neighbours, wherever the file has them now.
 */
const shapeOf = (hunk: Hunk): string => {
  const runs: { above: string | null; changed: string[]; below: string | null }[] = [];
  let above: string | null = null;
  let run: (typeof runs)[number] | null = null;
  for (const line of hunk.lines) {
    if (isChange(line)) {
      if (run === null) {
        run = { above, changed: [], below: null };
        runs.push(run);
      }
      run.changed.push(`${line.kind}:${line.text}`);
    } else {
      if (run !== null) run.below = line.text;
      run = null;
      above = line.text;
    }
  }
  return JSON.stringify(runs);
};

/**
 * Each hunk of `diff` *seen*, *changed* or *new* against `lastReviewDiff`, the PR's diff when the
 * reviewer last reviewed it, and the hunks of that diff that are gone.
 *
 * A hunk is *seen* only when every line it adds or removes carries, by `carryPlace`, to a line of
 * the same kind and text in one hunk of the last review, every changed line of that hunk carries
 * back into it, and the two change the same lines between the same neighbours. It's *new* when no
 * line of it, context included, carries to a hunk of the last review, and *changed* otherwise. A
 * false *seen* hides code the reviewer didn't read, so whatever can't be told for certain is
 * *changed*. Line numbers don't count: a hunk the base moved down is still seen.
 */
export const deltaSince = (
  lastReviewDiff: readonly FileChange[],
  diff: readonly FileChange[],
): Delta => {
  const lastHunks = hunksOf(lastReviewDiff);
  const hunks = hunksOf(diff);
  const lastOrder = new Map([...lastHunks.keys()].map((id, at) => [id, at]));

  const classOf = (hunk: Hunk): DeltaHunk => {
    const carried = hunk.lines.map((line) => ({
      line,
      to: carryLine(hunk, line, diff, lastReviewDiff, lastHunks),
    }));
    const against = [
      ...new Set(carried.flatMap(({ to }) => (to === null ? [] : [to.hunkId]))),
    ].sort((a, b) => (lastOrder.get(a) ?? 0) - (lastOrder.get(b) ?? 0));
    if (against.length === 0) return { hunkId: hunk.id, class: "new", against };

    const changes = carried.filter(({ line }) => isChange(line));
    const [only, ...others] = against;
    const target = only === undefined ? undefined : lastHunks.get(only);
    const seen =
      target !== undefined &&
      changes.length > 0 &&
      changes.every(({ to }) => to !== null && to.sameKind && to.hunkId === only) &&
      target.lines.filter(isChange).every((line) => {
        const back = carryLine(target, line, lastReviewDiff, diff, hunks);
        return back !== null && back.sameKind && back.hunkId === hunk.id;
      }) &&
      shapeOf(target) === shapeOf(hunk) &&
      // A context line can carry to a neighbouring hunk of the last review: then it isn't one.
      others.length === 0;
    return { hunkId: hunk.id, class: seen ? "seen" : "changed", against };
  };

  const classes = diff.flatMap((file) => file.hunks.map(classOf));
  const reached = new Set(classes.flatMap(({ against }) => against));
  const gone = lastReviewDiff.flatMap((file) =>
    file.hunks.filter(
      (hunk) =>
        !reached.has(hunk.id) &&
        hunk.lines.every(
          (line) => !isChange(line) || carryLine(hunk, line, lastReviewDiff, diff, hunks) === null,
        ),
    ),
  );
  return { hunks: classes, gone };
};

/** Above this many line pairs, a hunk's interdiff shows every line of both as changed. */
export const MAX_INTERDIFF_CELLS = 4_000_000;

interface SideLine {
  readonly number: number;
  readonly text: string;
  readonly noNewlineAtEnd: boolean;
}

const newSide = (hunk: Hunk): readonly SideLine[] =>
  hunk.lines.flatMap(({ kind, newLine, text, noNewlineAtEnd }) =>
    kind === "del" || newLine === null ? [] : [{ number: newLine, text, noNewlineAtEnd }],
  );

/**
 * A changed hunk read against what the reviewer saw: its new side against the new side of the
 * last review's hunks it carries to, as a diff of its own. Old numbers are the lines' numbers at
 * the last review's head, new ones at the PR's head now. Every line of both sides is in it.
 */
export const interdiff = (hunk: Hunk, against: readonly Hunk[]): readonly DiffLine[] => {
  const before = against.flatMap(newSide);
  const after = newSide(hunk);
  const removed = (line: SideLine): DiffLine => ({
    kind: "del",
    oldLine: line.number,
    newLine: null,
    text: line.text,
    noNewlineAtEnd: line.noNewlineAtEnd,
  });
  const added = (line: SideLine): DiffLine => ({
    kind: "add",
    oldLine: null,
    newLine: line.number,
    text: line.text,
    noNewlineAtEnd: line.noNewlineAtEnd,
  });
  if (before.length * after.length > MAX_INTERDIFF_CELLS) {
    return [...before.map(removed), ...after.map(added)];
  }

  // The longest common subsequence of the two sides' texts, from the end.
  const width = after.length + 1;
  const common = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * width + j] =
        before[i]?.text === after[j]?.text
          ? (common[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(common[(i + 1) * width + j] ?? 0, common[i * width + j + 1] ?? 0);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const old = before[i];
    const now = after[j];
    if (old !== undefined && now !== undefined && old.text === now.text) {
      lines.push({
        kind: "context",
        oldLine: old.number,
        newLine: now.number,
        text: now.text,
        noNewlineAtEnd: now.noNewlineAtEnd,
      });
      i += 1;
      j += 1;
    } else if (
      old !== undefined &&
      (now === undefined || (common[(i + 1) * width + j] ?? 0) >= (common[i * width + j + 1] ?? 0))
    ) {
      lines.push(removed(old));
      i += 1;
    } else if (now !== undefined) {
      lines.push(added(now));
      j += 1;
    }
  }
  return lines;
};
