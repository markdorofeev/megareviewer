import { bitbucketBugfix } from "./bitbucket-bugfix.ts";
import type { PullRequestFixture } from "./fixture.ts";
import { promptInjection } from "./prompt-injection.ts";
import { refactorMove } from "./refactor-move.ts";
import { smallFeature } from "./small-feature.ts";

export { fileChange, hunk } from "./builders.ts";
export { fixtureReviewers, type PullRequestFixture } from "./fixture.ts";
export {
  smallFeatureAnalysis,
  smallFeatureFiles,
  smallFeatureInput,
  smallFeatureIntent,
  smallFeaturePublication,
} from "./small-feature-analysis.ts";
export { smallFeaturePushed } from "./small-feature-pushed.ts";
export {
  smallFeatureLastReview,
  smallFeaturePushedFiles,
  smallFeatureSince,
} from "./small-feature-since.ts";
export { smallFeatureStatus } from "./small-feature-status.ts";
export { smallFeatureThreadList, smallFeatureThreads } from "./small-feature-threads.ts";
export { bitbucketBugfix, promptInjection, refactorMove, smallFeature };

export const allFixtures: readonly PullRequestFixture[] = [
  smallFeature,
  refactorMove,
  bitbucketBugfix,
  promptInjection,
];
