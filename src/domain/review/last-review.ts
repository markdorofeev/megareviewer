import { z } from "zod";
import {
  DeltaClass,
  DiffLine,
  deltaSince,
  type FileChange,
  Hunk,
  HunkId,
  interdiff,
} from "../diff/index.ts";
import { Sha, Timestamp } from "./primitives.ts";

/**
 * The newest review the reviewer submitted on a PR and the PR's head when they did: from a
 * publication on this machine, or from the host, where it may have been submitted on the host's
 * own page.
 */
export const LastReview = z
  .object({
    headSha: Sha,
    at: Timestamp,
    source: z.enum(["megareviewer", "host"]),
  })
  .readonly();
export type LastReview = z.infer<typeof LastReview>;

/**
 * The newest of the reviews published from this machine and the host's answer, by time. On a tie,
 * which a review published here and read back from the host is, this machine's: its head is the
 * analysis it was published from.
 */
export const lastReviewOf = (
  local: readonly LastReview[],
  host: LastReview | null,
): LastReview | null =>
  [...local, ...(host === null ? [] : [host])].reduce<LastReview | null>(
    (newest, review) =>
      newest === null || Date.parse(review.at) > Date.parse(newest.at) ? review : newest,
    null,
  );

/** A hunk of the PR as it is, its class since the last review, and, when changed, its interdiff. */
export const SinceHunk = z
  .object({
    hunkId: HunkId,
    class: DeltaClass,
    /** A changed hunk read against the lines the reviewer saw; null for the others. */
    interdiff: z.array(DiffLine).readonly().nullable(),
  })
  .readonly();
export type SinceHunk = z.infer<typeof SinceHunk>;

/** What the PR changed since the reviewer's last review: what Since your review shows. */
export const SinceLastReview = z
  .object({
    lastReview: LastReview,
    /** Every hunk of the analysis, in diff order. */
    hunks: z.array(SinceHunk).readonly(),
    /** The last review's hunks none of whose lines is in the PR now, with the lines they had. */
    gone: z.array(Hunk).readonly(),
  })
  .readonly();
export type SinceLastReview = z.infer<typeof SinceLastReview>;

/**
 * The delta since the last review as the page reads it, or null when there's nothing to show: the
 * analysis is the last review's head, or nothing is changed, new or gone.
 */
export const sinceLastReview = (
  lastReview: LastReview,
  lastReviewDiff: readonly FileChange[],
  diff: readonly FileChange[],
): SinceLastReview | null => {
  const { hunks, gone } = deltaSince(lastReviewDiff, diff);
  if (gone.length === 0 && hunks.every((hunk) => hunk.class === "seen")) return null;
  const now = new Map(diff.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)));
  const then = new Map(
    lastReviewDiff.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  return {
    lastReview,
    hunks: hunks.map(({ hunkId, class: kind, against }) => {
      const hunk = now.get(hunkId);
      const seen = against.flatMap((id) => then.get(id) ?? []);
      return {
        hunkId,
        class: kind,
        interdiff: kind === "changed" && hunk !== undefined ? interdiff(hunk, seen) : null,
      };
    }),
    gone,
  };
};
