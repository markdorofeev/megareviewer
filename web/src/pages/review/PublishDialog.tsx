import { useEffect, useId, useState } from "react";
import {
  type AnalysisId,
  type HunkComment,
  isEmptyPublication,
  type Publication,
  type PublicationComment,
  PublicationId,
  type PublicationReceipt,
  type PublicationVerdict,
} from "../../../../src/domain/review/index.ts";
import { type ApiError, errorMessage, useApi, useMutation } from "../../api/index.ts";
import { cn } from "../../lib/utils.ts";
import { CommentField, DANGER, type Format, WARNING } from "../../review/index.ts";
import { Button } from "../../ui/button.tsx";
import { Dialog } from "./Dialog.tsx";
import { Segmented } from "./Segmented.tsx";

const VERDICTS: readonly { readonly value: PublicationVerdict; readonly label: string }[] = [
  { value: "comment", label: "Comment" },
  { value: "approve", label: "Approve" },
  { value: "request_changes", label: "Request changes" },
];

/** Text as it will be posted: its own line breaks, never HTML. */
const POSTED = "whitespace-pre-wrap wrap-anywhere";

/**
 * What the button posts, the verdict last: "Submit 2 comments", "Submit and approve", "Submit 2
 * comments and request changes", or "Submit the summary" when that's all a comment says. It never
 * reads "Approve" alone, which would be the name of the verdict's own button too.
 */
export const submitLabel = (verdict: PublicationVerdict, count: number): string => {
  const what = count === 0 ? "" : ` ${count} ${count === 1 ? "comment" : "comments"}`;
  if (verdict === "comment") return what === "" ? "Submit the summary" : `Submit${what}`;
  return `Submit${what} and ${verdict === "approve" ? "approve" : "request changes"}`;
};

/** "src/cart.ts:5–7 (old side)": where a comment posts. */
const commentLocation = ({ path, line, startLine, side }: PublicationComment): string =>
  `${path}:${startLine === undefined ? line : `${startLine}–${line}`}${side === "old" ? " (old side)" : ""}`;

/**
 * The comments as they will be posted, the verdict the reviewer picks, an optional summary, and a
 * button that says what it posts. Nothing is posted that isn't shown here: the summary goes as
 * written. An author can only comment, as hosts don't let them approve their own PR, and the
 * dialog says so where the choice is. Each time it opens it's a review of its own, so once one is
 * submitted the next is another, with its own verdict, which starts as the one it was opened on.
 */
export const PublishDialog = ({
  analysisId,
  hunkComments,
  formats,
  isAuthor,
  published,
  verdict: opensOn = "comment",
  onClose,
  onPublished,
}: {
  readonly analysisId: AnalysisId;
  readonly hunkComments: readonly HunkComment[];
  /** The formats the PR's host renders, which the summary's toolbar offers. */
  readonly formats?: readonly Format[];
  /** The reviewer wrote the PR, so the review can only comment. */
  readonly isAuthor: boolean;
  /** A review was published from this analysis already, so this one is another. */
  readonly published: boolean;
  /** The verdict it opens on: the bar's menu item that opened it. */
  readonly verdict?: PublicationVerdict;
  readonly onClose: () => void;
  /**
   * With the verdict it posted, which is a comment on the reviewer's own PR, and how many line
   * comments went with it.
   */
  readonly onPublished: (
    receipt: PublicationReceipt,
    verdict: PublicationVerdict,
    posted: number,
  ) => void;
}) => {
  const { client } = useApi();
  const id = useId();
  const [summary, setSummary] = useState("");
  const [verdict, setVerdict] = useState<PublicationVerdict>(opensOn);
  const [preview, setPreview] = useState<Publication | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  // What posts on the PR as it is now, once the host says it has new commits.
  const [current, setCurrent] = useState<Publication | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirmStale, setConfirmStale] = useState(false);
  const [allowStale, setAllowStale] = useState(false);
  // The same on every retry, so a review whose answer was lost isn't posted twice.
  const [publicationId] = useState(() => PublicationId.parse(crypto.randomUUID()));
  const publish = useMutation(client.publish);

  // The comments, and what the summary gets after the reviewer's text, don't depend on it.
  useEffect(() => {
    let current = true;
    void client.previewPublication(analysisId, { summary: "", hunkComments }).then((result) => {
      if (!current) return;
      setPreview(result.ok ? result.value : null);
      setPreviewError(result.ok ? null : result.error);
    });
    return () => {
      current = false;
    };
  }, [analysisId, client, hunkComments]);

  const chosen = isAuthor ? "comment" : verdict;
  const shown = current ?? preview;
  const count = shown?.comments.length ?? hunkComments.length;
  const leftOut =
    current === null || preview === null
      ? []
      : preview.comments.filter(({ key }) => !current.comments.some((one) => one.key === key));
  const label = submitLabel(chosen, count);
  // A comment with nothing in it: GitHub refuses it, and Bitbucket would post nothing.
  const nothing = shown !== null && isEmptyPublication({ ...shown, verdict: chosen, summary });

  const send = async (stale: boolean) => {
    setAllowStale(stale);
    setConfirmStale(false);
    setPreviewError(null);
    const result = await publish.run(analysisId, {
      publicationId,
      summary,
      allowStale: stale,
      hunkComments,
      verdict: chosen,
    });
    if (result.ok) {
      onPublished(result.value, chosen, count);
    } else if (result.error.code === "stale-analysis") {
      publish.reset();
      if (hunkComments.length > 0) {
        setChecking(true);
        const now = await client.previewPublication(analysisId, {
          summary: "",
          hunkComments,
          allowStale: true,
        });
        setChecking(false);
        if (!now.ok) return setPreviewError(now.error);
        setCurrent(now.value);
      }
      setConfirmStale(true);
    }
  };

  return (
    // A column whose comments scroll on their own, so however many and long they are, the verdict,
    // the summary and Submit stay in view; on a window too short even for those, it all scrolls.
    <Dialog title="Submit review" onClose={onClose} className="flex flex-col sm:max-w-2xl">
      {published && (
        <p className="shrink-0 text-muted-foreground">
          Your earlier review is on the pull request. This one posts as another, with its own
          verdict.
        </p>
      )}
      {previewError !== null ? (
        <p className={DANGER} role="alert">
          Couldn't read what will be posted. {errorMessage(previewError)}
        </p>
      ) : shown === null ? (
        <p className="text-muted-foreground">Reading the comments…</p>
      ) : (
        shown.comments.length > 0 && (
          <section
            data-slot="publish-comments"
            aria-label="Comments to post"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard needs to reach it.
            tabIndex={0}
            className="-mx-4 min-h-12 overflow-y-auto overscroll-contain border-y px-4 py-3 -outline-offset-2"
          >
            <ul aria-label="Comments" className="flex flex-col gap-1.5">
              {shown.comments.map((comment) => (
                <li
                  key={comment.key}
                  className="min-w-0 border-l-2 border-l-muted-foreground py-0.5 pl-2.5"
                >
                  <code className="font-mono text-code-compact text-muted-foreground">
                    {commentLocation(comment)}
                  </code>
                  <p className={POSTED}>{comment.body}</p>
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      <div className="flex shrink-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-caption text-muted-foreground">Verdict</span>
            <Segmented
              legend="Verdict"
              options={VERDICTS.map((option) => ({
                ...option,
                disabled: isAuthor && option.value !== "comment",
              }))}
              value={chosen}
              onChange={setVerdict}
            />
          </div>
          {isAuthor && (
            <p className="text-caption text-muted-foreground">
              You opened this pull request, and its author can't approve it or request changes, so
              your review comments.
            </p>
          )}
        </div>

        <CommentField
          autoFocus
          aria-label="Summary"
          formats={formats}
          placeholder="Summary (optional)"
          value={summary}
          onChange={setSummary}
        />

        {confirmStale ? (
          <div className={cn(WARNING, "flex flex-col gap-2")} role="alert">
            {leftOut.length > 0 && (
              <>
                <p>
                  {leftOut.length === 1
                    ? "The new commits changed the lines under this comment, so it won't post and stays a draft:"
                    : `The new commits changed the lines under these ${leftOut.length} comments, so they won't post and stay drafts:`}
                </p>
                <ul className="max-h-24 overflow-y-auto">
                  {leftOut.map((comment) => (
                    <li key={comment.key}>
                      <code className="font-mono text-code-compact wrap-anywhere">
                        {commentLocation(comment)}
                      </code>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p>This PR changed since the analysis. Submit anyway?</p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setConfirmStale(false);
                  setCurrent(null);
                }}
              >
                Cancel
              </Button>
              <Button disabled={nothing} onClick={() => void send(true)}>
                Submit anyway
              </Button>
            </div>
          </div>
        ) : (
          <>
            {publish.error !== null && (
              <div className={DANGER} role="alert">
                <p>Couldn't submit. {errorMessage(publish.error)}</p>
                <p className="text-muted-foreground">
                  Retrying is safe: comments that were already posted aren't posted again.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {nothing && (
                <p id={`${id}-nothing`} className="mr-auto text-caption text-muted-foreground">
                  Nothing to post yet: write a summary, or approve or request changes.
                </p>
              )}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                disabled={publish.pending || checking || preview === null || nothing}
                aria-describedby={nothing ? `${id}-nothing` : undefined}
                onClick={() => void send(allowStale)}
              >
                {publish.pending || checking
                  ? "Submitting…"
                  : publish.error !== null
                    ? "Retry"
                    : label}
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
};
