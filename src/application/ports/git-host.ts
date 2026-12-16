import type {
  CommentKey,
  HostError,
  HostKind,
  HostUser,
  Publication,
  PublicationReceipt,
  PullRequest,
  PullRequestRef,
  PullRequestSummary,
  RepoRef,
} from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";

export interface FileAt {
  readonly sha: string;
  readonly path: string;
}

export interface PublishOptions {
  /** The head SHA the comments' line numbers refer to. */
  readonly headSha: string;
  /** Keys already posted by an earlier, partly failed attempt. Never posted again. */
  readonly alreadyPosted: ReadonlySet<CommentKey>;
  /** Called once per posted key, as soon as the host confirms it. */
  readonly onPosted: (key: CommentKey, hostCommentId: string) => Promise<void>;
}

export interface GitHost {
  readonly host: HostKind;
  /**
   * What a line comment is anchored on: any commit of the PR, or only its diff as it is now, where
   * lines of an older head would be other lines.
   */
  readonly commentsOn: "commit" | "current-diff";
  /** Who the credentials belong to. `repo` is the one at hand, which a host may need to ask by. */
  currentUser(repo?: RepoRef): Promise<Result<HostUser, HostError>>;
  getPullRequest(ref: PullRequestRef): Promise<Result<PullRequest, HostError>>;
  /**
   * File contents at commits, in the order of `files`: null for a file that doesn't exist at its
   * commit or that the host won't serve because it's too large. Hosts that can fetch many files
   * in one request do, so fewer requests can fail.
   */
  getFiles(
    repo: RepoRef,
    files: readonly FileAt[],
  ): Promise<Result<readonly (string | null)[], HostError>>;
  /** Open PRs where the current user is a requested reviewer or the author. */
  listPullRequests(): Promise<Result<PullRequestSummary[], HostError>>;
  /**
   * The PRs among `refs` that are still open, as PRs to review, keeping each ref as given. A
   * merged, declined or closed PR is left out, and so is one the host doesn't find or won't
   * show.
   */
  getOpenPullRequests(
    refs: readonly PullRequestRef[],
  ): Promise<Result<PullRequestSummary[], HostError>>;
  /**
   * Skips keys in alreadyPosted and calls onPosted per key it posts, so a partial publish can be
   * retried (Bitbucket posts comments one by one).
   */
  publish(
    ref: PullRequestRef,
    publication: Publication,
    options: PublishOptions,
  ): Promise<Result<PublicationReceipt, HostError>>;
  /**
   * Takes back the current user's approval of the PR. With none to take back it does nothing, so
   * a retry after a lost answer is harmless.
   */
  revokeApproval(ref: PullRequestRef): Promise<Result<null, HostError>>;
}
