import type { AnalysisId } from "../../domain/review/index.ts";
import { createAnalysisRunner } from "./analyses.ts";
import { createClarificationUseCases } from "./clarifications.ts";
import type { AppDeps } from "./deps.ts";
import { createFeatureFlagUseCases } from "./feature-flags.ts";
import { createFixCheckUseCases } from "./fix-checks.ts";
import { createPreferenceUseCases } from "./preferences.ts";
import { createPullRequestStatusUseCases } from "./pull-request-status.ts";
import { createReviewUseCases } from "./review.ts";
import { createSinceLastReviewUseCases } from "./since-last-review.ts";
import { createStatusUseCases } from "./status.ts";
import { createThreadUseCases } from "./threads.ts";
import { forgetOldTranscripts, getTranscript } from "./transcripts.ts";
import { forgetOldCopies } from "./unchanged-callers.ts";

/** Every use case the HTTP API calls. Expected failures are results with an `ErrorCode`. */
export const createUseCases = (deps: AppDeps, options: { readonly version: string }) => {
  const runner = createAnalysisRunner(deps);
  const review = createReviewUseCases(deps);
  const status = createStatusUseCases(deps, options.version);
  const threads = createThreadUseCases(deps);
  const pullRequestStatus = createPullRequestStatusUseCases(deps);
  const since = createSinceLastReviewUseCases(deps);
  const preferences = createPreferenceUseCases(deps);
  const clarifications = createClarificationUseCases(deps);
  const flags = createFeatureFlagUseCases(deps);
  const fixChecks = createFixCheckUseCases(deps, {
    sinceLastReview: since.sinceLastReview,
    getFileContent: review.getFileContent,
  });
  return {
    startAnalysis: runner.startAnalysis,
    retryAnalysis: runner.retryAnalysis,
    runModel: runner.runModel,
    removeModelRun: runner.removeModelRun,
    recoverInterruptedAnalyses: runner.recoverInterruptedAnalyses,
    forgetOldCopies: () => forgetOldCopies(deps),
    forgetOldTranscripts: () => forgetOldTranscripts(deps),
    getTranscript: getTranscript(deps),
    // A review opened with the flag on starts its history, however the page got to it.
    getAnalysisView: async (id: AnalysisId) => {
      await runner.startHistory(id);
      return review.getAnalysisView(id);
    },
    getFileContent: review.getFileContent,
    recordPointState: review.recordPointState,
    askAboutPoint: clarifications.askAboutPoint,
    getClarification: clarifications.getClarification,
    failInterruptedClarifications: clarifications.failInterruptedClarifications,
    previewPublication: review.previewPublication,
    carryDrafts: review.carryDrafts,
    publishReview: review.publishReview,
    revokeApproval: review.revokeApproval,
    listPullRequests: status.listPullRequests,
    getStatus: status.getStatus,
    getReviewActivity: status.getReviewActivity,
    getThreads: threads.getThreads,
    getPullRequestStatus: pullRequestStatus.getPullRequestStatus,
    sinceLastReview: since.sinceLastReview,
    checkFixes: fixChecks.checkFixes,
    recheckFix: fixChecks.recheckFix,
    checkingFixes: fixChecks.checkingFixes,
    storedFixChecks: fixChecks.storedFixChecks,
    failInterruptedFixChecks: fixChecks.failInterruptedFixChecks,
    getAttachment: threads.getAttachment,
    replyToThread: threads.replyToThread,
    resolveThread: threads.resolveThread,
    postComment: threads.postComment,
    getPreferences: preferences.getPreferences,
    addPreference: preferences.addPreference,
    updatePreference: preferences.updatePreference,
    deletePreference: preferences.deletePreference,
    suggestPreferences: preferences.suggestPreferences,
    decideProposal: preferences.decideProposal,
    setGuidelineSwitch: preferences.setGuidelineSwitch,
    getHarnessUse: preferences.getHarnessUse,
    getFeatureFlags: flags.getFeatureFlags,
    setFeatureFlag: flags.setFeatureFlag,
  };
};

export type UseCases = ReturnType<typeof createUseCases>;
