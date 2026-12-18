import { z } from "zod";
import { LineHistoryView } from "../src/domain/history/index.ts";
import {
  Analysis,
  AnalysisId,
  Clarification,
  ClarificationId,
  CodeFacts,
  DisplacedDraft,
  Effort,
  FeatureFlag,
  FixCheck,
  GuidelineFile,
  GuidelinePath,
  Harness,
  HarnessLinkKind,
  HostKind,
  HostUser,
  HunkComment,
  MAX_QUESTION_LENGTH,
  ModelOptionId,
  ModelOptions,
  PointId,
  PointReview,
  PointState,
  Preference,
  PreferenceId,
  PreferenceKind,
  PreferenceProposal,
  PreferenceScope,
  PreferenceText,
  ProposalId,
  Publication,
  PublicationId,
  PublicationReceipt,
  PublicationVerdict,
  type PullRequestRef,
  PullRequestStatus,
  PullRequestSummary,
  RepoRef,
  ReviewActivity,
  Sha,
  SinceLastReview,
  StageName,
  StageStatus,
  ThreadComment,
  ThreadId,
  ThreadList,
  TranscriptId,
  WrittenFinding,
} from "../src/domain/review/index.ts";

/** Every /api request carries the session token in this header. */
export const TOKEN_HEADER = "x-megareviewer-token";
/** The events endpoint takes the token in this query parameter: EventSource can't set headers. */
export const TOKEN_QUERY_PARAM = "token";

/**
 * The UI's address for a PR before its analysis exists: opened, it starts the analysis and goes on
 * to the review. The CLI opens it for a PR link given on the command line.
 */
export const pullRequestPath = ({ repo, number }: PullRequestRef): string =>
  `/pr/${repo.host}/${[repo.owner, repo.repo].map(encodeURIComponent).join("/")}/${number}`;

export const HostStatus = z
  .object({
    configured: z.boolean(),
    user: HostUser.nullable(),
    error: z.string().nullable(),
  })
  .readonly();
export type HostStatus = z.infer<typeof HostStatus>;

export const StatusResponse = z
  .object({
    version: z.string(),
    hosts: z.object({ github: HostStatus, bitbucket: HostStatus }).readonly(),
    jira: z.object({ configured: z.boolean() }).readonly(),
    /**
     * The models "Request AI review" can run on, enabled or not: each one's `via` says what runs
     * it and who pays ("Claude Code, on your Pro plan"), `reason` why it can't.
     */
    model: ModelOptions,
    /** The folder searched for clones of a PR's repository, in full; null when the search is off. */
    cloneSearchFolder: z.string().nullable(),
    /** The folder megareviewer downloads its own copies of repositories to; null when that's off. */
    downloadFolder: z.string().nullable(),
  })
  .readonly();
export type StatusResponse = z.infer<typeof StatusResponse>;

export const PullRequestListResponse = z
  .object({
    items: z.array(PullRequestSummary).readonly(),
    /** Hosts that failed to list; the others' PRs are still in items. */
    errors: z.array(z.object({ host: HostKind, message: z.string() }).readonly()).readonly(),
  })
  .readonly();
export type PullRequestListResponse = z.infer<typeof PullRequestListResponse>;

export const StartAnalysisRequest = z.object({ url: z.string().min(1) }).readonly();
export type StartAnalysisRequest = z.infer<typeof StartAnalysisRequest>;

/**
 * The option to run the passes on; the server's default without one, or without a body. `tour`
 * asks for the steps pass too, which the review page does only with its Tour switch on.
 * `findingsEffort` is the findings pass's effort, high without one.
 */
export const RunModelRequest = z
  .object({
    optionId: ModelOptionId.optional(),
    tour: z.boolean().optional(),
    findingsEffort: Effort.optional(),
  })
  .readonly()
  .optional();
export type RunModelRequest = z.infer<typeof RunModelRequest>;

export const AnalysisIdResponse = z.object({ analysisId: AnalysisId }).readonly();
export type AnalysisIdResponse = z.infer<typeof AnalysisIdResponse>;

export const AnalysisView = z
  .object({
    analysis: Analysis,
    pointReviews: z.array(PointReview).readonly(),
    /** The questions asked about the points of the run, by point and then in order. */
    clarifications: z.array(Clarification).readonly(),
    /** Every fix check of the analysis's threads, against any last review, for Run details. */
    fixChecks: z.array(FixCheck).readonly().default([]),
    publication: PublicationReceipt.nullable(),
    /** The current user opened the PR, so the review can only comment, not approve. */
    isAuthor: z.boolean(),
    /** The current user's ID on the host, as its reviewers are named; null when unknown. */
    currentUserId: z.string().nullable(),
    /** The PR has new commits since this analysis. */
    stale: z.boolean(),
    /** The PR's other analyses, whose drafts come to this one; none while it's stale. */
    otherAnalyses: z.array(AnalysisId).readonly(),
    /** Its line history, for Run details and the findings that cite it; null with the flag off. */
    lineHistory: LineHistoryView.nullable(),
  })
  .readonly();
export type AnalysisView = z.infer<typeof AnalysisView>;

/** An analysis without its model run: what the code made, and no states of points left. */
export const RemovedModelRun = z
  .object({ analysis: Analysis, pointReviews: z.array(PointReview).readonly() })
  .readonly();
export type RemovedModelRun = z.infer<typeof RemovedModelRun>;

export const PutPointStateRequest = z.object({ state: PointState }).readonly();
export type PutPointStateRequest = z.infer<typeof PutPointStateRequest>;

export const AskAboutPointRequest = z
  .object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) })
  .readonly();
export type AskAboutPointRequest = z.infer<typeof AskAboutPointRequest>;

/** Comments on hunk lines, raised points among them, and the verdict; a comment without one. */
const ReviewFields = {
  hunkComments: z.array(HunkComment).readonly().optional(),
  verdict: PublicationVerdict.nullable().optional(),
};

export const PublicationPreviewRequest = z
  .object({
    summary: z.string(),
    /** Preview what publishing with it would post: the comments as the PR takes them now. */
    allowStale: z.boolean().optional(),
    ...ReviewFields,
  })
  .readonly();
export type PublicationPreviewRequest = z.infer<typeof PublicationPreviewRequest>;

export const CarryDraftsRequest = z
  .object({ from: AnalysisId, hunkComments: z.array(HunkComment).readonly() })
  .readonly();
export type CarryDraftsRequest = z.infer<typeof CarryDraftsRequest>;

/** The drafts on the analysis's lines, and the ones whose lines aren't in its diff. */
export const CarriedDrafts = z
  .object({
    hunkComments: z.array(HunkComment).readonly(),
    displaced: z.array(DisplacedDraft).readonly(),
  })
  .readonly();
export type CarriedDrafts = z.infer<typeof CarriedDrafts>;

export const PublishRequest = z
  .object({
    /** Chosen when the reviewer opens the dialog; a retry sends the same, a new review a new one. */
    publicationId: PublicationId,
    summary: z.string(),
    /** Publish even though the PR has new commits since the analysis. */
    allowStale: z.boolean(),
    ...ReviewFields,
  })
  .readonly();
export type PublishRequest = z.infer<typeof PublishRequest>;

// Server-sent events. The client refetches the analysis view on each but `progress`.

export const AnalysisUpdatedEvent = z.object({ stage: StageName, status: StageStatus }).readonly();
export type AnalysisUpdatedEvent = z.infer<typeof AnalysisUpdatedEvent>;

/**
 * The findings the findings pass has written so far, sent as the list grows, and empty when a retry
 * starts it again; a stream that opens while the pass runs starts with the latest. Their words are
 * the model's before megareviewer checked them: the view never has them, and the client refetches
 * nothing on this one.
 */
export const AnalysisProgressEvent = z
  .object({ findings: z.array(WrittenFinding).readonly() })
  .readonly();
export type AnalysisProgressEvent = z.infer<typeof AnalysisProgressEvent>;

/** Sent once the analysis is complete or failed. */
export const AnalysisDoneEvent = z.object({}).readonly();
export type AnalysisDoneEvent = z.infer<typeof AnalysisDoneEvent>;

/** A clarification's answer as far as it's written, sent as it grows; a late stream starts with it. */
export const ClarificationTextEvent = z.object({ text: z.string() }).readonly();
export type ClarificationTextEvent = z.infer<typeof ClarificationTextEvent>;

/** Sent once, as `answered` or `failed`, with the clarification as it's stored; the stream ends. */
export const ClarificationEndEvent = z.object({ clarification: Clarification }).readonly();
export type ClarificationEndEvent = z.infer<typeof ClarificationEndEvent>;

/** A changed file at the PR's base or head commit; null when it isn't there. */
export const FileContentResponse = z.object({ content: z.string().nullable() }).readonly();
export type FileContentResponse = z.infer<typeof FileContentResponse>;

/** The PR's review threads, read live from the host. */
export const ThreadsResponse = ThreadList;
export type ThreadsResponse = z.infer<typeof ThreadsResponse>;

export const ReplyRequest = z.object({ body: z.string().trim().min(1) }).readonly();
export type ReplyRequest = z.infer<typeof ReplyRequest>;

/**
 * What the PR changed since the reviewer's last review, here or on the host; null when there's
 * nothing to show or it can't be read, which the page shows as nothing.
 */
export const SinceLastReviewResponse = z.object({ delta: SinceLastReview.nullable() }).readonly();
export type SinceLastReviewResponse = z.infer<typeof SinceLastReviewResponse>;

/** A thread of the reviewer's in Since your review: what the code shows, and Claude's check. */
export const ThreadFixCheck = z
  .object({
    threadId: ThreadId,
    facts: CodeFacts,
    /** Null when Claude hasn't checked it and won't: see `unchecked`. */
    check: FixCheck.nullable(),
  })
  .readonly();
export type ThreadFixCheck = z.infer<typeof ThreadFixCheck>;

/**
 * Each thread the reviewer started before their last review, with what the code shows since and
 * Claude's check, running or landed. Empty without a delta.
 */
export const FixChecksResponse = z
  .object({
    lastReviewHead: Sha.nullable(),
    threads: z.array(ThreadFixCheck).readonly(),
    /** Why Claude isn't checking the threads that have no check; null when it is or did. */
    unchecked: z.string().nullable(),
  })
  .readonly();
export type FixChecksResponse = z.infer<typeof FixChecksResponse>;

/** A thread's check as it's stored, sent as it starts and as it lands. */
export const FixCheckEvent = z.object({ check: FixCheck }).readonly();
export type FixCheckEvent = z.infer<typeof FixCheckEvent>;

/** Sent once no check of the analysis runs any more; the stream ends. */
export const FixChecksIdleEvent = z.object({}).readonly();
export type FixChecksIdleEvent = z.infer<typeof FixChecksIdleEvent>;

/** What posting one comment on its own answers: nothing; the threads are read again. */
export const CommentPosted = z.object({}).readonly();
export type CommentPosted = z.infer<typeof CommentPosted>;

export const ApprovalRevoked = z.object({}).readonly();
export type ApprovalRevoked = z.infer<typeof ApprovalRevoked>;

export const ResolveRequest = z.object({ resolved: z.boolean() }).readonly();
export type ResolveRequest = z.infer<typeof ResolveRequest>;
export const ResolveResponse = ResolveRequest;
export type ResolveResponse = z.infer<typeof ResolveResponse>;

/** Put in every pass's prompt, or left for a pass to read. */
export const GuidelineUse = z.enum(["prompt", "on-request"]);
export type GuidelineUse = z.infer<typeof GuidelineUse>;

/** A file a guideline file reaches. */
export const LinkedGuidelineFile = z
  .object({
    path: z.string(),
    bytes: z.number().int().nonnegative(),
    /** The file nearest the guideline file that links it, and how. */
    linkedFrom: z.string(),
    via: HarnessLinkKind,
    /** Its own switch; a guideline file's, whether a run uses it. */
    enabled: z.boolean(),
    /** How a run uses it when the guideline file it's listed under is on; null when it doesn't. */
    use: GuidelineUse.nullable(),
    /** How a run uses it with the switches as they are, which another guideline file can make it. */
    currentUse: GuidelineUse.nullable(),
    /** With the guideline file on, the file a run is given instead, which has the same content. */
    sameAs: z.string().nullable(),
  })
  .readonly();
export type LinkedGuidelineFile = z.infer<typeof LinkedGuidelineFile>;

export const RepositoryGuidelineFile = GuidelineFile.unwrap()
  .extend({
    /** Null when it's off, or when it's on and no run can be given it. */
    use: GuidelineUse.nullable(),
    /** The file with the same content a run is given instead. */
    sameAs: z.string().nullable(),
    /**
     * The files it reaches that no guideline file before it does, and the guideline files it links,
     * nearest first; none while the harness isn't loaded.
     */
    linked: z.array(LinkedGuidelineFile).readonly(),
    /** How many of the files it reaches each other guideline file lists. */
    listedElsewhere: z
      .array(z.object({ path: GuidelinePath, files: z.number().int().positive() }).readonly())
      .readonly(),
  })
  .readonly();
export type RepositoryGuidelineFile = z.infer<typeof RepositoryGuidelineFile>;

/** A repository the preferences page lists, with the guideline files it has and what they link. */
export const RepositoryPreferences = z
  .object({
    repo: RepoRef,
    /** Null when they couldn't be looked for, with why in `guidelineNote`. */
    guidelineFiles: z.array(RepositoryGuidelineFile).readonly().nullable(),
    guidelineNote: z.string().nullable(),
    /** The limit the search for linked files stopped at, and the files it left out. */
    harnessCut: Harness.unwrap().shape.cut,
    harnessSkipped: Harness.unwrap().shape.skipped,
    /** Why the linked files aren't here, or aren't the latest analysis's. */
    harnessNote: z.string().nullable(),
  })
  .readonly();
export type RepositoryPreferences = z.infer<typeof RepositoryPreferences>;

export const PreferencesView = z
  .object({
    preferences: z.array(Preference).readonly(),
    /** The proposals the reviewer hasn't decided on. */
    proposals: z.array(PreferenceProposal).readonly(),
    /** The repositories analyzed lately, then the others that have a preference. */
    repositories: z.array(RepositoryPreferences).readonly(),
  })
  .readonly();
export type PreferencesView = z.infer<typeof PreferencesView>;

export const AddPreferenceRequest = z
  .object({
    kind: PreferenceKind,
    text: PreferenceText,
    scope: PreferenceScope,
    /** learned: a rule saved from a point, with "Don't flag things like this". Else written. */
    source: z.enum(["written", "learned"]).optional(),
  })
  .readonly();
export type AddPreferenceRequest = z.infer<typeof AddPreferenceRequest>;

export const UpdatePreferenceRequest = z
  .object({
    kind: PreferenceKind.optional(),
    text: PreferenceText.optional(),
    scope: PreferenceScope.optional(),
    enabled: z.boolean().optional(),
  })
  .readonly();
export type UpdatePreferenceRequest = z.infer<typeof UpdatePreferenceRequest>;

export const PreferenceDeleted = z.object({}).readonly();
export type PreferenceDeleted = z.infer<typeof PreferenceDeleted>;

/** The repository to suggest for, and the option to make the call on; the default without one. */
export const SuggestPreferencesRequest = z
  .object({ repo: RepoRef, optionId: ModelOptionId.optional() })
  .readonly();
export type SuggestPreferencesRequest = z.infer<typeof SuggestPreferencesRequest>;

export const SuggestedPreferences = z
  .object({
    /** The proposals this call added: none when the model had nothing new to say. */
    proposals: z.array(PreferenceProposal).readonly(),
    /** The review signals it read, and the reviewer's comments on the host none of them repeat. */
    signals: z.number().int().nonnegative(),
    comments: z.number().int().nonnegative(),
    /** The pull requests the comments were read from; 0 for a host it can't read them from. */
    pullRequests: z.number().int().nonnegative(),
  })
  .readonly();
export type SuggestedPreferences = z.infer<typeof SuggestedPreferences>;

/** Accepting a proposal, with what the reviewer changed in it, or rejecting it. */
export const DecideProposalRequest = z
  .object({
    decision: z.enum(["accept", "reject"]),
    kind: PreferenceKind.optional(),
    text: PreferenceText.optional(),
    scope: PreferenceScope.optional(),
  })
  .readonly();
export type DecideProposalRequest = z.infer<typeof DecideProposalRequest>;

/** The preference an accepted proposal became; null for a rejected one. */
export const ProposalDecided = z.object({ preference: Preference.nullable() }).readonly();
export type ProposalDecided = z.infer<typeof ProposalDecided>;

/** A guideline file, or any file of the repository's latest harness. */
export const GuidelineSwitchRequest = z
  .object({ repo: RepoRef, path: z.string().min(1), enabled: z.boolean() })
  .readonly();
export type GuidelineSwitchRequest = z.infer<typeof GuidelineSwitchRequest>;

/** How an AI review of an analysis's pull request would use its harness: read live. */
export const HarnessUse = z
  .object({
    /** none: nothing has loaded it. */
    status: z.enum(["loading", "ready", "none", "failed"]),
    /** The files put in every pass's prompt. */
    inPrompt: z.array(z.string()).readonly(),
    /** How many more a pass can read. */
    onRequest: z.number().int().nonnegative(),
  })
  .readonly();
export type HarnessUse = z.infer<typeof HarnessUse>;

export const ErrorCode = z.enum([
  "bad-request",
  "unsupported-url",
  "host-not-configured",
  "unauthorized",
  "not-found",
  "stale-analysis",
  "analysis-not-complete",
  "host-error",
  "model-error",
  "model-unavailable",
  "conflict",
  "internal",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ERROR_STATUS = {
  "bad-request": 400,
  "unsupported-url": 400,
  "host-not-configured": 400,
  unauthorized: 401,
  "not-found": 404,
  "stale-analysis": 409,
  "analysis-not-complete": 409,
  "host-error": 502,
  "model-error": 502,
  "model-unavailable": 503,
  conflict: 409,
  internal: 500,
} as const satisfies Record<ErrorCode, number>;

/** The body of every non-2xx response. */
export const ErrorResponse = z
  .object({ error: z.object({ code: ErrorCode, message: z.string() }).readonly() })
  .readonly();
export type ErrorResponse = z.infer<typeof ErrorResponse>;

const AnalysisParams = z.object({ id: AnalysisId }).readonly();
const PointParams = z.object({ id: AnalysisId, pointId: PointId }).readonly();
const FileParams = z
  .object({ id: AnalysisId, side: z.enum(["base", "head"]), path: z.string().min(1) })
  .readonly();
const ThreadParams = z.object({ id: AnalysisId, threadId: ThreadId }).readonly();
const PreferenceParams = z.object({ preferenceId: PreferenceId }).readonly();
const ProposalParams = z.object({ proposalId: ProposalId }).readonly();
/** Any name, so one the code doesn't have answers not-found rather than bad-request. */
const FeatureFlagParams = z.object({ name: z.string().min(1) }).readonly();

/** Every feature flag the code has, with its state on this machine. */
export const FeatureFlagsView = z.object({ flags: z.array(FeatureFlag).readonly() }).readonly();
export type FeatureFlagsView = z.infer<typeof FeatureFlagsView>;

export const SetFeatureFlagRequest = z.object({ enabled: z.boolean() }).readonly();
export type SetFeatureFlagRequest = z.infer<typeof SetFeatureFlagRequest>;
const NoParams = z.object({}).readonly();

export interface JsonRoute {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly params: z.ZodType<Readonly<Record<string, string>>>;
  /** null for routes without a body. */
  readonly request: z.ZodType | null;
  readonly response: z.ZodType;
}

/** Every JSON route, shared by the server and the web client. */
export const routes = {
  getStatus: {
    method: "GET",
    path: "/api/status",
    params: NoParams,
    request: null,
    response: StatusResponse,
  },
  listPullRequests: {
    method: "GET",
    path: "/api/pull-requests",
    params: NoParams,
    request: null,
    response: PullRequestListResponse,
  },
  /**
   * The reviews and comments posted from megareviewer on this machine in the last 27 weeks: the
   * page shows 26, and sorts them into its own local days.
   */
  getReviewActivity: {
    method: "GET",
    path: "/api/review-activity",
    params: NoParams,
    request: null,
    response: ReviewActivity,
  },
  /** Starts an analysis, or returns the existing one for the same PR, head SHA and pipeline. */
  startAnalysis: {
    method: "POST",
    path: "/api/analyses",
    params: NoParams,
    request: StartAnalysisRequest,
    response: AnalysisIdResponse,
  },
  getAnalysis: {
    method: "GET",
    path: "/api/analyses/:id",
    params: AnalysisParams,
    request: null,
    response: AnalysisView,
  },
  /** A changed file's content, to open the unchanged lines around its changes. */
  getFileContent: {
    method: "GET",
    path: "/api/analyses/:id/files/:side/:path",
    params: FileParams,
    request: null,
    response: FileContentResponse,
  },
  /** Re-runs a failed analysis; a new head SHA gives a new analysis ID. */
  retryAnalysis: {
    method: "POST",
    path: "/api/analyses/:id/retry",
    params: AnalysisParams,
    request: null,
    response: AnalysisIdResponse,
  },
  /**
   * Runs the model's passes on a complete analysis, on the chosen option or the default, adding
   * to it in place; its events follow the run. Answers model-unavailable, with why, when the
   * option can't run, and bad-request for an unknown option or passes that are running or done.
   */
  runModel: {
    method: "POST",
    path: "/api/analyses/:id/model",
    params: AnalysisParams,
    request: RunModelRequest,
    response: AnalysisIdResponse,
  },
  /**
   * Takes the model's run off a complete analysis, for trying the passes again: the model's points
   * and their states go, and what the code made is back. Answers with the analysis as it now is.
   */
  removeModelRun: {
    method: "DELETE",
    path: "/api/analyses/:id/model",
    params: AnalysisParams,
    request: null,
    response: RemovedModelRun,
  },
  /** Raises, dismisses or reopens one of the model's points. */
  putPointState: {
    method: "PUT",
    path: "/api/analyses/:id/points/:pointId",
    params: PointParams,
    request: PutPointStateRequest,
    response: PointReview,
  },
  /**
   * Asks Claude about one of the run's points, on the run's option: answers with the clarification,
   * answering, whose events stream the answer. Answers conflict while one answers on that point,
   * and model-unavailable, with why, when the option can't run now.
   */
  askAboutPoint: {
    method: "POST",
    path: "/api/analyses/:id/points/:pointId/clarifications",
    params: PointParams,
    request: AskAboutPointRequest,
    response: Clarification,
  },
  /** Exactly what publishing would post. */
  previewPublication: {
    method: "POST",
    path: "/api/analyses/:id/publication/preview",
    params: AnalysisParams,
    request: PublicationPreviewRequest,
    response: Publication,
  },
  /** Moves drafts from another analysis of the PR, `from`, to this one's diff. Changes nothing. */
  carryDrafts: {
    method: "POST",
    path: "/api/analyses/:id/drafts",
    params: AnalysisParams,
    request: CarryDraftsRequest,
    response: CarriedDrafts,
  },
  publish: {
    method: "POST",
    path: "/api/analyses/:id/publication",
    params: AnalysisParams,
    request: PublishRequest,
    response: PublicationReceipt,
  },
  /**
   * Takes back the reviewer's approval of the PR on its host, at once; never retried. Nothing to
   * take back answers the same.
   */
  revokeApproval: {
    method: "DELETE",
    path: "/api/analyses/:id/approval",
    params: AnalysisParams,
    request: null,
    response: ApprovalRevoked,
  },
  /** The PR's review threads, live from the host: not part of the analysis. */
  getThreads: {
    method: "GET",
    path: "/api/analyses/:id/threads",
    params: AnalysisParams,
    request: null,
    response: ThreadsResponse,
  },
  /**
   * Where the PR stands on its host: its state and reviewers now, and the checks on the
   * analysis's head commit. Live, like threads: not part of the analysis.
   */
  getPullRequestStatus: {
    method: "GET",
    path: "/api/analyses/:id/pull-request-status",
    params: AnalysisParams,
    request: null,
    response: PullRequestStatus,
  },
  /**
   * Each hunk seen, changed or new since the reviewer's last review, a changed one's diff against
   * the lines they saw, and the hunks gone since. Not part of the analysis: the last review moves
   * without its head or pipeline version.
   */
  getSinceLastReview: {
    method: "GET",
    path: "/api/analyses/:id/delta",
    params: AnalysisParams,
    request: null,
    response: SinceLastReviewResponse,
  },
  /**
   * The fix check of each thread the reviewer started before their last review: what the code
   * shows, at once, and Claude's check, which the first call starts, apart from the request, on the
   * model option the last model call used. Idempotent: checks stored or running start nothing.
   * Never resolves a thread or posts on the host.
   */
  checkFixes: {
    method: "POST",
    path: "/api/analyses/:id/fix-checks",
    params: AnalysisParams,
    request: null,
    response: FixChecksResponse,
  },
  /**
   * Checks one thread again, alone: answers its check, checking. Conflict while it's checked, and
   * model-unavailable, with why, when there's no model to check with.
   */
  recheckFix: {
    method: "POST",
    path: "/api/analyses/:id/fix-checks/:threadId",
    params: ThreadParams,
    request: null,
    response: FixCheck,
  },
  /** The harness an AI review of the analysis's pull request would use. Not part of the analysis. */
  getHarness: {
    method: "GET",
    path: "/api/analyses/:id/harness",
    params: AnalysisParams,
    request: null,
    response: HarnessUse,
  },
  /** Posts a reply at once; never retried. */
  replyToThread: {
    method: "POST",
    path: "/api/analyses/:id/threads/:threadId/replies",
    params: ThreadParams,
    request: ReplyRequest,
    response: ThreadComment,
  },
  /**
   * Posts one comment on lines of the diff at once, as a thread of its own rather than with the
   * review; never retried. Answers conflict when the PR's new commits changed the lines.
   */
  postComment: {
    method: "POST",
    path: "/api/analyses/:id/comments",
    params: AnalysisParams,
    request: HunkComment,
    response: CommentPosted,
  },
  /** Resolves or reopens a thread at once; never retried. */
  resolveThread: {
    method: "PUT",
    path: "/api/analyses/:id/threads/:threadId/resolved",
    params: ThreadParams,
    request: ResolveRequest,
    response: ResolveResponse,
  },
  /**
   * What the reviewer wants an AI review to look for and leave out: their preferences, the
   * proposals waiting for them, and each repository's guideline files.
   */
  getPreferences: {
    method: "GET",
    path: "/api/preferences",
    params: NoParams,
    request: null,
    response: PreferencesView,
  },
  /** Adds a preference, enabled. Answers bad-request when its scope already has 50 enabled. */
  addPreference: {
    method: "POST",
    path: "/api/preferences",
    params: NoParams,
    request: AddPreferenceRequest,
    response: Preference,
  },
  /**
   * Proposes preferences for a repository from the review signals recorded on its pull requests
   * and the reviewer's own comments on its host, in one model call on the chosen option or the
   * default: the response is its result, with no events. With nothing to read, no proposals and
   * no call. Answers model-unavailable, with why, when the option can't run.
   */
  suggestPreferences: {
    method: "POST",
    path: "/api/preferences/suggestions",
    params: NoParams,
    request: SuggestPreferencesRequest,
    response: SuggestedPreferences,
  },
  /**
   * Switches a file of a repository's harness on or off for the model runs on its pull requests,
   * and answers the repository as it is then: one switch can change how other files are used.
   */
  setGuidelineSwitch: {
    method: "PUT",
    path: "/api/preferences/guidelines",
    params: NoParams,
    request: GuidelineSwitchRequest,
    response: RepositoryPreferences,
  },
  /** Accepts a pending proposal, which makes it a preference, or rejects it. */
  decideProposal: {
    method: "PUT",
    path: "/api/preferences/proposals/:proposalId",
    params: ProposalParams,
    request: DecideProposalRequest,
    response: ProposalDecided,
  },
  /** Changes a preference's kind, text, scope or switch. */
  updatePreference: {
    method: "PUT",
    path: "/api/preferences/:preferenceId",
    params: PreferenceParams,
    request: UpdatePreferenceRequest,
    response: Preference,
  },
  deletePreference: {
    method: "DELETE",
    path: "/api/preferences/:preferenceId",
    params: PreferenceParams,
    request: null,
    response: PreferenceDeleted,
  },
  getFeatureFlags: {
    method: "GET",
    path: "/api/feature-flags",
    params: NoParams,
    request: null,
    response: FeatureFlagsView,
  },
  /** Switches a flag, saved at once; not-found for a name the code doesn't have. */
  setFeatureFlag: {
    method: "PUT",
    path: "/api/feature-flags/:name",
    params: FeatureFlagParams,
    request: SetFeatureFlagRequest,
    response: FeatureFlag,
  },
} as const satisfies Record<string, JsonRoute>;

export type RouteName = keyof typeof routes;

export const analysisEventsRoute = {
  method: "GET",
  path: "/api/analyses/:id/events",
  params: AnalysisParams,
  events: { updated: AnalysisUpdatedEvent, done: AnalysisDoneEvent },
} as const;

/**
 * A clarification's answer as it's written: `text` with the answer so far, then `answered` or
 * `failed`. Not the analysis's events, which follow a run and end with it. Takes the token in the
 * query, as the analysis's does.
 */
export const clarificationEventsRoute = {
  method: "GET",
  path: "/api/analyses/:id/clarifications/:clarificationId/events",
  params: z.object({ id: AnalysisId, clarificationId: ClarificationId }).readonly(),
  events: {
    text: ClarificationTextEvent,
    answered: ClarificationEndEvent,
    failed: ClarificationEndEvent,
  },
} as const;

/**
 * The analysis's fix checks as each starts and lands: `check`, then `idle` once none runs, and
 * the stream ends. Opened late, it sends the checks stored for the current last review first. Not
 * the analysis's events, which follow a run and end with it; takes the token in the query.
 */
export const fixCheckEventsRoute = {
  method: "GET",
  path: "/api/analyses/:id/fix-checks/events",
  params: AnalysisParams,
  events: { check: FixCheckEvent, idle: FixChecksIdleEvent },
} as const;

/**
 * An image or video pasted into the PR's comments, served by the local server from the host's
 * own attachment store. The answer is the file, not JSON. `<img>` and `<video>` can't set headers,
 * so this route, like the events one, takes the token in the query.
 */
export const attachmentRoute = {
  method: "GET",
  path: "/api/analyses/:id/attachment",
  params: AnalysisParams,
  query: z.object({ url: z.url({ protocol: /^https$/ }) }).readonly(),
} as const;

/**
 * A model call's transcript, its whole conversation as plain text, opened in a tab of its own from
 * Run details. A link can't set headers, so this route also takes the token in the query.
 */
export const transcriptRoute = {
  method: "GET",
  path: "/api/analyses/:id/transcripts/:transcript",
  params: z.object({ id: AnalysisId, transcript: TranscriptId }).readonly(),
} as const;

/** Fills a route path's `:name` segments with URL-encoded params. */
export const routePath = (path: string, params: Readonly<Record<string, string>>): string =>
  path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`missing path param ${name} for ${path}`);
    return encodeURIComponent(value);
  });
