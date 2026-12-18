import { type FileChange, parseUnifiedDiff } from "../../../domain/diff/index.ts";
import {
  type LastReview,
  type SinceLastReview,
  sinceLastReview,
} from "../../../domain/review/index.ts";
import { smallFeature } from "./small-feature.ts";
import { smallFeaturePushed } from "./small-feature-pushed.ts";

const parsed = (diff: string): readonly FileChange[] => {
  const files = parseUnifiedDiff(diff);
  if (!files.ok) throw new Error(files.error.message);
  return files.value;
};

/** small-feature's diff after its author pushed again, parsed. */
export const smallFeaturePushedFiles = parsed(smallFeaturePushed.diff);

/** The reviewer published a review of small-feature before the push. */
export const smallFeatureLastReview: LastReview = {
  headSha: smallFeature.pullRequest.headSha,
  at: "2026-10-21T09:30:00.000Z",
  source: "megareviewer",
};

/** What the push changed since that review: receipts.ts's one hunk, the rest seen. */
export const smallFeatureSince: SinceLastReview = (() => {
  const since = sinceLastReview(
    smallFeatureLastReview,
    parsed(smallFeature.pullRequest.diff),
    smallFeaturePushedFiles,
  );
  if (since === null) throw new Error("small-feature's push changed nothing");
  return since;
})();
