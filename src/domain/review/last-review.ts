import { z } from "zod";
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
