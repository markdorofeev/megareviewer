import type { HostError, HostKind, LastReview, PullRequestRef } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";
import type { CheckoutError } from "./local-checkout.ts";

/** Two commits a PR's diff was read between: its base, and the head it had then. */
export interface DiffRange {
  /** A commit of the base branch: the diff starts at its merge base with `head`. */
  readonly base: string;
  readonly head: string;
}

/**
 * What a PR was when the reviewer last reviewed it: the head of their newest review, and the PR's
 * diff at a head it had. Read live from the host, never written.
 */
export interface PullRequestHistory {
  readonly host: HostKind;
  /**
   * The newest review the credentials' user submitted on the PR, with the head it was on, or null
   * when they submitted none. A review still pending isn't one.
   */
  lastReview(ref: PullRequestRef): Promise<Result<LastReview | null, HostError>>;
  /**
   * The PR's unified diff as it was at `range.head`: from the merge base of the two commits to
   * the head, as the host shows a PR. Not-found when the host no longer has a commit.
   */
  diffAt(ref: PullRequestRef, range: DiffRange): Promise<Result<string, HostError>>;
}

/** A PR's diff read from a git repository on this machine, which never fetches. */
export interface CheckoutDiffs {
  /** `git diff base...head` in the repository in `dir`, as unified diff text. */
  diffAt(dir: string, range: DiffRange): Promise<Result<string, CheckoutError>>;
}
