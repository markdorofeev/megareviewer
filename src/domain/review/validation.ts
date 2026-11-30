import { type Hunk, HunkId } from "../diff/index.ts";

/** The referenced IDs that aren't known, each once, in first-seen order. */
export const validateHunkReferences = (
  known: ReadonlySet<HunkId>,
  referenced: readonly string[],
): string[] => [...new Set(referenced.filter((id) => knownHunkId(id, known) === null))];

/** The analysis's ID for a reference the model wrote, or null when it names none of its hunks. */
export const knownHunkId = (id: string, known: ReadonlySet<HunkId>): HunkId | null => {
  const parsed = HunkId.safeParse(id);
  return parsed.success && known.has(parsed.data) ? parsed.data : null;
};

/** The hunk a reference the model wrote names, if it's one of the analysis's. */
export const hunkNamed = (id: string, hunks: ReadonlyMap<HunkId, Hunk>): Hunk | undefined => {
  const parsed = HunkId.safeParse(id);
  return parsed.success ? hunks.get(parsed.data) : undefined;
};

/** How many edits a near miss may be from the hunk ID it means. */
const NEAR_EDITS = 2;

/** Whether `a` becomes `b` in at most `max` insertions, deletions, substitutions or swaps. */
const within = (a: string, b: string, max: number): boolean => {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (before[j - 2] ?? 0) + 1);
      }
      row.push(best);
    }
    before = previous;
    previous = row;
  }
  return (previous[b.length] ?? max + 1) <= max;
};

/**
 * The hunk a reference that names none of them nearly names: the one ID within two edits of it,
 * when exactly one is and it `fits`. Hunk IDs are 16 hex digits of a hash, so a near miss is a slip
 * of the model's and not another hunk; two near ones are a reason not to guess.
 */
export const nearHunkId = (
  id: string,
  known: Iterable<HunkId>,
  fits: (hunkId: HunkId) => boolean = () => true,
): HunkId | null => {
  const near = [...known].filter((one) => within(id, one, NEAR_EDITS));
  const [only] = near;
  return near.length === 1 && only !== undefined && fits(only) ? only : null;
};
