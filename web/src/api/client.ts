import type { z } from "zod";
import {
  type AddPreferenceRequest,
  type AskAboutPointRequest,
  attachmentRoute,
  type CarryDraftsRequest,
  type DecideProposalRequest,
  ErrorResponse,
  type GuidelineSwitchRequest,
  type JsonRoute,
  type PublicationPreviewRequest,
  type PublishRequest,
  type PutPointStateRequest,
  type ReplyRequest,
  type ResolveRequest,
  type RouteName,
  type RunModelRequest,
  routePath,
  routes,
  type SetFeatureFlagRequest,
  type StartAnalysisRequest,
  type SuggestPreferencesRequest,
  TOKEN_HEADER,
  TOKEN_QUERY_PARAM,
  transcriptRoute,
  type UpdatePreferenceRequest,
} from "../../../contracts/index.ts";
import type {
  AnalysisId,
  HunkComment,
  PointId,
  PreferenceId,
  ProposalId,
  ThreadId,
  TranscriptId,
} from "../../../src/domain/review/index.ts";
import { err, ok, type Result } from "../../../src/domain/shared/index.ts";
import type { ApiError } from "./errors.ts";

export interface ApiClientOptions {
  readonly fetch: typeof fetch;
  readonly token: string;
  /** The server rejected the session token, so the app can ask for a fresh link. */
  readonly onUnauthorized: () => void;
}

const VERSION_MISMATCH =
  "The server sent a response this page doesn't understand, so the server and the UI may be different versions. Reload the page.";

const UNREACHABLE = "Can't reach megareviewer. Check that it's still running in your terminal.";

/** One typed function per route of the HTTP API contract. Every response is parsed. */
export const createApiClient = (options: ApiClientOptions) => {
  const send = async <Schema extends z.ZodType>(
    route: JsonRoute & { readonly response: Schema },
    params: Readonly<Record<string, string>>,
    body?: unknown,
  ): Promise<Result<z.output<Schema>, ApiError>> => {
    let response: Response;
    try {
      response = await options.fetch(routePath(route.path, params), {
        method: route.method,
        headers: {
          [TOKEN_HEADER]: options.token,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return err({ code: "unreachable", message: UNREACHABLE });
    }
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      if (response.status === 401) options.onUnauthorized();
      const failure = ErrorResponse.safeParse(json);
      if (failure.success) return err(failure.data.error);
      // Not one of ours: the Vite proxy with no server behind it, or a stray process on the port.
      return err({
        code: response.status >= 500 ? "unreachable" : "internal",
        message: response.status >= 500 ? UNREACHABLE : VERSION_MISMATCH,
      });
    }
    const parsed = route.response.safeParse(json);
    return parsed.success ? ok(parsed.data) : err({ code: "internal", message: VERSION_MISMATCH });
  };

  const routeCalls = {
    getStatus: () => send(routes.getStatus, {}),
    listPullRequests: () => send(routes.listPullRequests, {}),
    getReviewActivity: () => send(routes.getReviewActivity, {}),
    startAnalysis: (body: StartAnalysisRequest) => send(routes.startAnalysis, {}, body),
    getAnalysis: (id: AnalysisId) => send(routes.getAnalysis, { id }),
    getFileContent: (id: AnalysisId, side: "base" | "head", path: string) =>
      send(routes.getFileContent, { id, side, path }),
    retryAnalysis: (id: AnalysisId) => send(routes.retryAnalysis, { id }),
    runModel: (id: AnalysisId, body: RunModelRequest = {}) => send(routes.runModel, { id }, body),
    removeModelRun: (id: AnalysisId) => send(routes.removeModelRun, { id }),
    putPointState: (id: AnalysisId, pointId: PointId, body: PutPointStateRequest) =>
      send(routes.putPointState, { id, pointId }, body),
    askAboutPoint: (id: AnalysisId, pointId: PointId, body: AskAboutPointRequest) =>
      send(routes.askAboutPoint, { id, pointId }, body),
    previewPublication: (id: AnalysisId, body: PublicationPreviewRequest) =>
      send(routes.previewPublication, { id }, body),
    carryDrafts: (id: AnalysisId, body: CarryDraftsRequest) =>
      send(routes.carryDrafts, { id }, body),
    publish: (id: AnalysisId, body: PublishRequest) => send(routes.publish, { id }, body),
    revokeApproval: (id: AnalysisId) => send(routes.revokeApproval, { id }),
    getThreads: (id: AnalysisId) => send(routes.getThreads, { id }),
    getPullRequestStatus: (id: AnalysisId) => send(routes.getPullRequestStatus, { id }),
    getSinceLastReview: (id: AnalysisId) => send(routes.getSinceLastReview, { id }),
    checkFixes: (id: AnalysisId) => send(routes.checkFixes, { id }),
    recheckFix: (id: AnalysisId, threadId: ThreadId) => send(routes.recheckFix, { id, threadId }),
    getHarness: (id: AnalysisId) => send(routes.getHarness, { id }),
    replyToThread: (id: AnalysisId, threadId: ThreadId, body: ReplyRequest) =>
      send(routes.replyToThread, { id, threadId }, body),
    resolveThread: (id: AnalysisId, threadId: ThreadId, body: ResolveRequest) =>
      send(routes.resolveThread, { id, threadId }, body),
    postComment: (id: AnalysisId, body: HunkComment) => send(routes.postComment, { id }, body),
    getPreferences: () => send(routes.getPreferences, {}),
    addPreference: (body: AddPreferenceRequest) => send(routes.addPreference, {}, body),
    suggestPreferences: (body: SuggestPreferencesRequest) =>
      send(routes.suggestPreferences, {}, body),
    setGuidelineSwitch: (body: GuidelineSwitchRequest) => send(routes.setGuidelineSwitch, {}, body),
    decideProposal: (proposalId: ProposalId, body: DecideProposalRequest) =>
      send(routes.decideProposal, { proposalId }, body),
    updatePreference: (preferenceId: PreferenceId, body: UpdatePreferenceRequest) =>
      send(routes.updatePreference, { preferenceId }, body),
    deletePreference: (preferenceId: PreferenceId) =>
      send(routes.deletePreference, { preferenceId }),
    getFeatureFlags: () => send(routes.getFeatureFlags, {}),
    setFeatureFlag: (name: string, body: SetFeatureFlagRequest) =>
      send(routes.setFeatureFlag, { name }, body),
  } satisfies Record<RouteName, unknown>;

  return {
    ...routeCalls,
    /**
     * Where the page loads an image or video pasted into the PR's comments: the local server,
     * which fetches it from the host. For `src`, so the token goes in the query.
     */
    attachmentUrl: (id: AnalysisId, url: string): string =>
      `${routePath(attachmentRoute.path, { id })}?${new URLSearchParams({ url, [TOKEN_QUERY_PARAM]: options.token })}`,
    /** A model call's transcript, for a link that opens it in a tab of its own. */
    transcriptUrl: (id: AnalysisId, transcript: TranscriptId): string =>
      `${routePath(transcriptRoute.path, { id, transcript })}?${new URLSearchParams({ [TOKEN_QUERY_PARAM]: options.token })}`,
  };
};

export type ApiClient = ReturnType<typeof createApiClient>;
