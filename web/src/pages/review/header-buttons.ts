import type {
  PublicationReceipt,
  PublicationVerdict,
  ReviewerVerdict,
} from "../../../../src/domain/review/index.ts";

export const OWN_PR = "You opened this pull request, and its author can't approve it.";

export interface BarState {
  /** Claude's run finished, every pass done. */
  readonly aiDone: boolean;
  /** Claude is running. */
  readonly running: boolean;
  /** Line comments waiting for the review. */
  readonly pending: number;
  /** The reviewer wrote the PR. */
  readonly isAuthor: boolean;
  /** The PR has new commits since the analysis. */
  readonly stale: boolean;
  /** The reviewer's own verdict on the host, or null with none or while it's unknown. */
  readonly verdict: ReviewerVerdict | null;
}

/** The split button that sends a review. */
export interface SubmitButton {
  /** Approve at once, or open the dialog to submit the review. */
  readonly main: "approve" | "review";
  readonly filled: boolean;
  /** Line comments the review will post. */
  readonly count: number;
  /** Why the main Approve can't be used, on the reviewer's own PR. */
  readonly disabledReason: string | null;
  /** The verdicts in its menu, each opening the dialog on it. With none it isn't split. */
  readonly menu: readonly PublicationVerdict[];
}

export interface BarButtons {
  /** Revoke approval, before the split button: the reviewer's approval stands. */
  readonly revoke: boolean;
  /** Null once the reviewer has approved and nothing waits. */
  readonly submit: SubmitButton | null;
}

/**
 * What the bar offers. While comments wait, Submit review… is the main action, filled, and
 * approving is in its menu, so the comments go with the approval rather than staying behind.
 * With none, Approve is, filled once Claude's run is done unless the reviewer already requested
 * changes or the PR has new commits, when approving isn't the next step; never before Claude's
 * run, when the AI tint is the strongest thing on the row. Once the reviewer has approved,
 * Revoke approval shows, never filled, and the split button only with comments to post: an
 * approval is the whole review until there's something more to say. On their own PR the
 * reviewer can only comment.
 */
export const barButtons = ({
  aiDone,
  running,
  pending,
  isAuthor,
  stale,
  verdict,
}: BarState): BarButtons => {
  const approved = verdict === "approved";
  if (pending > 0) {
    const menu: readonly PublicationVerdict[] = isAuthor
      ? []
      : approved
        ? ["request_changes"]
        : ["approve", "request_changes"];
    return {
      revoke: approved,
      submit: { main: "review", filled: true, count: pending, disabledReason: null, menu },
    };
  }
  if (approved) return { revoke: true, submit: null };
  const filled = aiDone && !running && !isAuthor && !stale && verdict !== "changes-requested";
  return {
    revoke: false,
    submit: {
      main: "approve",
      filled,
      count: 0,
      disabledReason: isAuthor ? OWN_PR : null,
      menu: isAuthor ? ["comment"] : ["request_changes", "comment"],
    },
  };
};

/**
 * A menu item's words: each opens the dialog, and approving there takes the waiting comments
 * along, which it says.
 */
export const menuLabel = (verdict: PublicationVerdict, count: number): string => {
  if (verdict === "approve" && count > 0) {
    return `Approve with ${count} ${count === 1 ? "comment" : "comments"}…`;
  }
  return verdict === "approve"
    ? "Approve…"
    : verdict === "request_changes"
      ? "Request changes…"
      : "Comment…";
};

/** What the bar says of the reviewer's review: their verdict on the host, else that one was sent. */
export interface VerdictLabel {
  readonly kind: ReviewerVerdict | "submitted";
  /** The latest review published from this analysis; null when the host gave no link or none was. */
  readonly url: string | null;
  /** Line comments the review submitted from the page posted, 0 with none or none submitted. */
  readonly posted: number;
}

/**
 * The host's verdict while it's known; while it isn't, "Submitted" if a review was sent from here,
 * since that much is certain. A host-known reviewer with no verdict says nothing.
 */
export const verdictLabel = (
  verdict: ReviewerVerdict | null,
  known: boolean,
  publication: PublicationReceipt | null,
  posted = 0,
): VerdictLabel | null => {
  const url = publication?.url ?? null;
  if (known) return verdict === null ? null : { kind: verdict, url, posted };
  return publication === null ? null : { kind: "submitted", url, posted };
};

/**
 * The reviewer's verdict once a review they published lands: a comment leaves an approval or a
 * request for changes standing, as both hosts count them.
 */
export const verdictAfter = (
  published: PublicationVerdict,
  before: ReviewerVerdict | null,
): ReviewerVerdict =>
  published === "approve"
    ? "approved"
    : published === "request_changes"
      ? "changes-requested"
      : (before ?? "commented");
