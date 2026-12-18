import type { FileChange, HunkId } from "./types.ts";

/** Lines a diff shows on one side: new is the head side, old the base. A range starts at `startLine`. */
export interface DiffPlace {
  readonly path: string;
  readonly side: "new" | "old";
  readonly line: number;
  readonly startLine?: number | undefined;
}

export interface CarriedPlace extends DiffPlace {
  readonly hunkId: HunkId;
}

interface ShownLines {
  readonly hunkId: HunkId;
  readonly numbers: readonly number[];
  readonly texts: readonly string[];
}

const shownLines = (file: FileChange, side: DiffPlace["side"]): readonly ShownLines[] =>
  file.hunks.map((hunk) => {
    const lines = hunk.lines.flatMap(({ oldLine, newLine, text }) => {
      const number = side === "new" ? newLine : oldLine;
      return number === null ? [] : [{ number, text }];
    });
    return {
      hunkId: hunk.id,
      numbers: lines.map((line) => line.number),
      texts: lines.map((line) => line.text),
    };
  });

const isAt = (texts: readonly string[], run: readonly string[], at: number): boolean =>
  run.every((text, offset) => texts[at + offset] === text);

/** Every place `run` is found, as a hunk and an index in it. */
const placesOf = (hunks: readonly ShownLines[], run: readonly string[]) =>
  hunks.flatMap((hunk) =>
    hunk.texts.flatMap((_, at) => (isAt(hunk.texts, run, at) ? [{ hunk, at }] : [])),
  );

/** How many lines are the same going from `a[i]` and `b[j]`, a `step` at a time. */
const sameFrom = (
  a: readonly string[],
  i: number,
  b: readonly string[],
  j: number,
  step: 1 | -1,
): number => {
  let count = 0;
  while (a[i + count * step] !== undefined && a[i + count * step] === b[j + count * step]) {
    count += 1;
  }
  return count;
};

/** The file in `to` that `file` is now: under its path, renamed since, or under its name before a rename. */
const sameFile = (file: FileChange, to: readonly FileChange[]): FileChange | undefined =>
  to.find((one) => one.path === file.path) ??
  to.find((one) => one.oldPath !== null && one.oldPath === (file.oldPath ?? file.path)) ??
  to.find((one) => file.oldPath !== null && one.path === file.oldPath);

/**
 * Where lines of one diff of a PR are in another, or null when they can't be told for certain:
 * changed, no longer shown, or found in more than one place. The lines are matched whole, with the
 * longest run of lines around them that both diffs show, which has to be found once in each and say
 * something: a lone brace matches anywhere. A comment on the wrong code is worse than one the
 * reviewer has to place again.
 */
export const carryPlace = (
  place: DiffPlace,
  from: readonly FileChange[],
  to: readonly FileChange[],
): CarriedPlace | null => {
  const { side, line, startLine } = place;
  const file = from.find((one) => one.path === place.path);
  const target = file && sameFile(file, to);
  if (file === undefined || target === undefined) return null;

  const before = shownLines(file, side);
  const after = shownLines(target, side);
  const source = before.find(
    ({ numbers }) => numbers.includes(line) && numbers.includes(startLine ?? line),
  );
  if (source === undefined) return null;
  // A hunk's ID names its path, lines and numbers, so the same one shows the same lines.
  if (after.some((hunk) => hunk.hunkId === source.hunkId)) {
    return { ...place, hunkId: source.hunkId };
  }

  const start = source.numbers.indexOf(startLine ?? line);
  const end = source.numbers.indexOf(line);
  const candidates = placesOf(after, source.texts.slice(start, end + 1)).map(({ hunk, at }) => {
    const above = sameFrom(source.texts, start - 1, hunk.texts, at - 1, -1);
    const below = sameFrom(source.texts, end + 1, hunk.texts, at + end - start + 1, 1);
    return { hunk, at, above, below, around: above + below };
  });
  const most = Math.max(...candidates.map(({ around }) => around));
  const [best, ...ties] = candidates.filter(({ around }) => around === most);
  if (best === undefined || ties.length > 0) return null;

  const run = source.texts.slice(start - best.above, end + best.below + 1);
  if (!/[\p{L}\p{N}]/u.test(run.join("\n")) || placesOf(before, run).length > 1) return null;

  const first = best.hunk.numbers[best.at];
  const last = best.hunk.numbers[best.at + end - start];
  if (first === undefined || last === undefined) return null;
  return {
    path: target.path,
    side,
    line: last,
    ...(startLine === undefined ? {} : { startLine: first }),
    hunkId: best.hunk.hunkId,
  };
};

/** The text of lines a diff shows, or null when it doesn't show them. */
export const textAt = (
  place: DiffPlace,
  files: readonly FileChange[],
): readonly string[] | null => {
  const file = files.find((one) => one.path === place.path);
  if (file === undefined) return null;
  for (const { numbers, texts } of shownLines(file, place.side)) {
    const start = numbers.indexOf(place.startLine ?? place.line);
    const end = numbers.indexOf(place.line);
    if (start !== -1 && end !== -1) return texts.slice(start, end + 1);
  }
  return null;
};
