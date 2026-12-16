import { z } from "zod";
import { carryPlace, type FileChange, textAt } from "../diff/index.ts";
import { commentFits, type HunkComment, type Publication } from "./publication.ts";

/** A draft whose lines the PR's new commits changed, with the lines as they were. */
export const DisplacedDraft = z
  .object({
    path: z.string().min(1),
    side: z.enum(["new", "old"]),
    line: z.number().int().positive(),
    startLine: z.number().int().positive().optional(),
    /** The text of the lines it was on. */
    lines: z.array(z.string()).readonly(),
    body: z.string(),
    suggestion: z.array(z.string()).readonly().optional(),
  })
  .readonly();
export type DisplacedDraft = z.infer<typeof DisplacedDraft>;

export interface CarriedDrafts {
  readonly hunkComments: readonly HunkComment[];
  readonly displaced: readonly DisplacedDraft[];
}

/**
 * Moves drafts from one diff of a PR to another: each is on the same lines there or displaced, so
 * none is lost. Null when a draft isn't on `from`, which the caller refuses.
 */
export const carryDrafts = (
  drafts: readonly HunkComment[],
  from: readonly FileChange[],
  to: readonly FileChange[],
): CarriedDrafts | null => {
  const hunks = new Map(from.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk])));
  const hunkComments: HunkComment[] = [];
  const displaced: DisplacedDraft[] = [];
  for (const draft of drafts) {
    const { hunkId, side, line, startLine, body, suggestion } = draft;
    const path = hunks.get(hunkId)?.path;
    if (path === undefined || !commentFits(hunks, draft)) return null;
    const place = { path, side, line, ...(startLine === undefined ? {} : { startLine }) };
    const text = { body, ...(suggestion === undefined ? {} : { suggestion }) };
    const carried = carryPlace(place, from, to);
    if (carried === null) {
      displaced.push({ ...place, lines: textAt(place, from) ?? [], ...text });
      continue;
    }
    const { path: _, ...at } = carried;
    hunkComments.push({ ...at, ...text });
  }
  return { hunkComments, displaced };
};

/**
 * A publication with its comments on another diff of the PR, without the ones whose lines changed.
 * Each keeps its key, which names the draft it came from, so a retry knows what was posted.
 */
export const carryPublication = (
  publication: Publication,
  from: readonly FileChange[],
  to: readonly FileChange[],
): Publication => ({
  ...publication,
  comments: publication.comments.flatMap((comment) => {
    const carried = carryPlace(comment, from, to);
    if (carried === null) return [];
    const { hunkId: _, ...place } = carried;
    return [{ ...comment, ...place }];
  }),
});
