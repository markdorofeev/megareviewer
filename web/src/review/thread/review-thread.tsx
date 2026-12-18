import { CheckIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  parseBody,
  previewOf,
  type ReviewThread,
  type ThreadComment,
} from "../../../../src/domain/review/index.ts";
import { cn, cssVars } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { CommentField, type CommentFieldHandle } from "../editor/comment-field.tsx";
import { type HostComments, suggestTool } from "../editor/host-comments.ts";
import { KeyHintLine } from "../shell/key-hint.tsx";
import { CommentCard } from "./comment-card.tsx";
import { absoluteTime, avatarColors, initialsOf, relativeTime } from "./people.ts";
import { lineRef, RefChip } from "./place-ref.tsx";
import { SelectionQuote } from "./selection-quote.tsx";
import { SuggestionDiff } from "./suggestion-diff.tsx";
import { ThreadBody } from "./thread-body.tsx";

export const CHIP =
  "inline-flex items-center gap-1 rounded-sm border px-1.5 text-caption font-medium";

export interface ReviewThreadProps {
  readonly thread: ReviewThread;
  /** The PR's author, whose comments carry an Author chip. */
  readonly authorId: string | null;
  /** The time "5 min ago" is counted from. */
  readonly now: number;
  /** The file's grammar, for coloring suggestions. */
  readonly language: string | null;
  /** The lines the thread covers at the head, which a suggestion replaces; null when unknown. */
  readonly covered: readonly string[] | null;
  /** What the PR's host makes of a comment: the reply's formats, and whether a range takes a suggestion. */
  readonly hostComments?: HostComments;
  /** Posts a reply; resolves to an error message, or null once it's posted. */
  readonly onReply?: (body: string) => Promise<string | null>;
  /** Resolves or reopens; resolves to an error message, or null once it's done. */
  readonly onResolve?: (resolved: boolean) => Promise<string | null>;
  /** Where an image or video pasted into a comment loads from; without it, they're named. */
  readonly mediaUrl?: (url: string) => string;
  /** Open with the reply field focused. */
  readonly replying?: boolean;
  /** A reply already in the field, posting or failed: for showing those states on made-up data. */
  readonly initialReply?: {
    readonly text: string;
    readonly status: "posting" | "failed";
    readonly error?: string;
  };
  /**
   * The thread the reviewer went to: it opens if it was folded and has a ring, as a point's card
   * does, until another is gone to.
   */
  readonly current?: boolean;
  /** Its element's ID, for going to it. */
  readonly anchorId?: string;
  /** The lines it's under, kept in view above it when it's gone to. */
  readonly linesAbove?: number;
  /**
   * Claude's check of whether the push since the reviewer's last review addressed it: its mark
   * beside the header, what it rests on under it, and whether it folds the thread to one line, as
   * an addressed thread does, until it's opened.
   */
  readonly fix?: {
    readonly mark: ReactNode;
    readonly detail: ReactNode;
    readonly folds: boolean;
    /** The reviewer opened it while it was folded: the page keeps it open from then on. */
    readonly onOpen?: () => void;
  };
  readonly className?: string;
}

const Initials = ({
  person,
}: {
  readonly person: { readonly id: string; readonly name: string };
}) => (
  <span
    aria-hidden="true"
    className={cn(
      "flex size-6 shrink-0 items-center justify-center rounded-full text-caption font-medium",
      avatarColors(person.id),
    )}
  >
    {initialsOf(person.name)}
  </span>
);

/** Where a thread is: its lines in the file, for screen readers and the "Earlier comments" list. */
export const threadPlace = (thread: ReviewThread): string => {
  const line = thread.line ?? thread.originalLine;
  if (line === null) return thread.path;
  const old = thread.side === "old" ? "old " : "";
  return thread.startLine !== null && thread.line !== null
    ? `${old}lines ${thread.startLine}–${line}`
    : `${old}line ${line}`;
};

/** Consecutive comments by one person, read under one header. */
const groupByAuthor = (
  comments: readonly ThreadComment[],
): readonly (readonly ThreadComment[])[] => {
  const groups: ThreadComment[][] = [];
  for (const comment of comments) {
    const last = groups.at(-1);
    if (last !== undefined && last[0]?.author.id === comment.author.id) last.push(comment);
    else groups.push([comment]);
  }
  return groups;
};

/**
 * A review thread from the host: its comments grouped by person, with their severities and
 * suggested changes, and a footer lined up with their text: a field to click into to reply, which
 * opens the real one in its place, and Resolve beside it. A resolved thread folds to one line.
 */
export const ReviewThreadView = ({
  thread,
  authorId,
  now,
  language,
  covered,
  hostComments,
  onReply,
  onResolve,
  replying = false,
  mediaUrl,
  initialReply,
  current = false,
  anchorId,
  linesAbove = 0,
  fix,
  className,
}: ReviewThreadProps) => {
  const folds = fix?.folds === true;
  const [open, setOpen] = useState((!thread.resolved && !folds) || current);
  // A check that lands addressed folds the thread, as the folding of a resolved one does.
  const [wasFolding, setWasFolding] = useState(folds);
  if (folds !== wasFolding) {
    setWasFolding(folds);
    if (folds && !current) setOpen(false);
  }
  const card = useRef<HTMLElement | null>(null);
  const height = useRef<number | null>(null);
  height.current = card.current?.getBoundingClientRect().height ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: slides only when it opens or folds.
  useLayoutEffect(() => {
    const element = card.current;
    const from = height.current;
    if (element === null || from === null || typeof element.animate !== "function") return;
    const to = element.getBoundingClientRect().height;
    const duration =
      Number.parseFloat(getComputedStyle(element).getPropertyValue("--landing-unfold")) || 0;
    if (duration === 0 || from === to) return;
    element.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px` }], {
      duration,
      easing: getComputedStyle(element).getPropertyValue("--ease-standard"),
    });
  }, [open]);
  // Gone to while folded, it opens; Hide still folds it after.
  const [wasCurrent, setWasCurrent] = useState(current);
  if (current !== wasCurrent) {
    setWasCurrent(current);
    if (current) setOpen(true);
  }
  const [composing, setComposing] = useState(initialReply !== undefined);
  const [focusAsked, setFocusAsked] = useState(0);
  const [reply, setReply] = useState(initialReply?.text ?? "");
  const [posting, setPosting] = useState(initialReply?.status === "posting");
  const [replyError, setReplyError] = useState<string | null>(
    initialReply?.status === "failed" ? (initialReply.error ?? "") : null,
  );
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const field = useRef<CommentFieldHandle>(null);
  const comments = useRef<HTMLDivElement>(null);
  const state = thread.resolved ? "resolved" : thread.outdated ? "outdated" : "open";
  const onHead = !thread.outdated && thread.line !== null && thread.side === "new";
  const canReply = onReply !== undefined && thread.can.reply;
  const canResolve = onResolve !== undefined && thread.can.resolve;
  // The field stays while there's something in it to lose: text, a post on its way, or a failure.
  const fieldShown = canReply && (composing || reply !== "" || posting || replyError !== null);

  const openField = () => {
    setOpen(true);
    setComposing(true);
    setFocusAsked((asked) => asked + 1);
  };

  useEffect(() => {
    // At the end of what's there; a field still loading takes the focus once it's shown.
    if (focusAsked > 0) field.current?.focus();
  }, [focusAsked]);

  // Quoted while the field isn't there yet: it goes in once the field is, after what's written.
  const pendingQuote = useRef<string | null>(null);
  const fieldRef = (handle: CommentFieldHandle | null) => {
    field.current = handle;
    const text = pendingQuote.current;
    if (handle === null || text === null) return;
    pendingQuote.current = null;
    handle.quote(text);
  };

  /** At the caret, with a line under it to write on. */
  const quote = (text: string) => {
    const open = field.current;
    if (open !== null) {
      open.quote(text);
      return;
    }
    pendingQuote.current = text;
    openField();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: opens when asked to, not on each render.
  useEffect(() => {
    if (replying) openField();
  }, [replying]);

  /** Back to the thread once the field is gone, so the focus isn't lost. */
  const threadElement = () => comments.current?.closest<HTMLElement>("[data-slot=review-thread]");
  const focusThread = () => threadElement()?.focus();

  const cancel = () => {
    if (posting) return;
    focusThread();
    setReply("");
    setReplyError(null);
    setComposing(false);
  };

  const send = async () => {
    const body = reply.trim();
    if (body === "" || posting || onReply === undefined) return;
    const article = threadElement();
    setPosting(true);
    setReplyError(null);
    const error = await onReply(body);
    setPosting(false);
    // The text stays after a failure: whether to send it again is the reviewer's call.
    if (error !== null) {
      setReplyError(error);
      return;
    }
    setReply("");
    setComposing(false);
    article?.focus();
  };

  const toggleResolved = async () => {
    if (onResolve === undefined || resolving) return;
    setResolving(true);
    setResolveError(null);
    const error = await onResolve(!thread.resolved);
    setResolving(false);
    if (error !== null) setResolveError(error);
    else setOpen(thread.resolved);
  };

  const suggestionView = (lines: readonly string[]) => (
    <SuggestionDiff
      title="Suggested change"
      removed={onHead ? covered : null}
      added={lines}
      language={language}
    />
  );

  const time = (comment: ThreadComment) => (
    <time
      dateTime={comment.createdAt}
      title={absoluteTime(comment.createdAt)}
      className="ml-auto shrink-0 pl-3 text-caption text-muted-foreground"
    >
      {relativeTime(comment.createdAt, now)}
    </time>
  );

  /**
   * One person's comments in a row: one header, the text lined up with their name, and each later
   * comment's own time at the right, under the header's. A line under their initials runs down a
   * run of several, so each reads as a comment of its own rather than a paragraph of the first.
   */
  const groupView = (group: readonly ThreadComment[]) => {
    const [head] = group;
    if (head === undefined) return null;
    return (
      <section
        data-slot="thread-group"
        className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2.5 gap-y-0.5"
      >
        <Initials person={head.author} />
        <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium">{head.author.name}</span>
          {authorId !== null && head.author.id === authorId && (
            <span className={cn(CHIP, "border-border bg-muted text-muted-foreground")}>Author</span>
          )}
          {time(head)}
        </header>
        {group.length > 1 ? (
          <span
            data-slot="thread-run"
            aria-hidden="true"
            className="flex justify-center pt-1.5 pb-1"
          >
            <span className="w-px bg-thread-run" />
          </span>
        ) : (
          <span aria-hidden="true" />
        )}
        <div className="flex min-w-0 flex-col gap-3">
          {group.map((comment, at) => {
            const { blocks } = parseBody(comment.body);
            return (
              <div key={comment.id} data-slot="thread-comment" className="flex items-baseline">
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                  <div className="w-full">
                    <ThreadBody
                      blocks={blocks}
                      suggestion={suggestionView}
                      {...(mediaUrl === undefined ? {} : { mediaUrl })}
                    />
                  </div>
                </div>
                {at > 0 && time(comment)}
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const [first] = thread.comments;
  const line = thread.line ?? thread.originalLine;
  const resolvedBy = thread.resolvedBy?.name;
  const hasActions = canReply || canResolve;
  return (
    <CommentCard
      as="article"
      ref={(element) => {
        card.current = element;
      }}
      state={state}
      data-slot="review-thread"
      id={anchorId}
      data-current={current || undefined}
      aria-label={`Thread on ${threadPlace(thread)}${thread.resolved ? ", resolved" : ""}`}
      // Not a tab stop, but the focus comes back to it when the reply field goes, or it's gone to.
      tabIndex={-1}
      style={cssVars({ "--lines-above": Math.min(linesAbove, 5) })}
      className={cn(
        "flex scroll-mt-[calc(6rem+var(--lines-above)*var(--text-code--line-height))] flex-col gap-3 -outline-offset-2",
        !open && "py-1.5",
        className,
      )}
    >
      {!open ? (
        <div className="flex min-h-7 flex-wrap items-center gap-2">
          {fix?.mark}
          {thread.resolved && (
            <span className="text-caption text-review-approved">
              <span aria-hidden="true">✓ </span>
              Resolved{resolvedBy === undefined ? "" : ` by ${resolvedBy}`}
            </span>
          )}
          {first !== undefined && (
            <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
              {first.author.name}: {previewOf(first.body)}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(true);
              if (folds) fix?.onOpen?.();
            }}
            aria-expanded={false}
          >
            Show {thread.comments.length} {thread.comments.length === 1 ? "comment" : "comments"}
          </Button>
        </div>
      ) : (
        <>
          <div
            data-slot="thread-header"
            className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-muted-foreground"
          >
            {fix !== undefined && <span className="mr-1 inline-flex">{fix.mark}</span>}
            {line !== null && (
              <>
                {thread.startLine !== null && thread.line !== null ? "Lines" : "Line"}{" "}
                <RefChip>
                  {lineRef(thread.side, thread.line === null ? null : thread.startLine, line)}
                </RefChip>
                <span>·</span>
              </>
            )}
            <span>
              {thread.comments.length} {thread.comments.length === 1 ? "comment" : "comments"}
            </span>
            {thread.outdated && (
              <span className={cn(CHIP, "border-border bg-muted text-muted-foreground")}>
                Outdated
              </span>
            )}
            {thread.resolved && (
              <span className="text-review-approved">
                <span aria-hidden="true">✓ </span>
                Resolved{resolvedBy === undefined ? "" : ` by ${resolvedBy}`}
              </span>
            )}
            {(thread.resolved || folds) && (
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)} aria-expanded>
                Hide
              </Button>
            )}
          </div>
          {fix?.detail}
          <div ref={comments} className="contents">
            {groupByAuthor(thread.comments).map((group, at) => (
              <Fragment key={group[0]?.id ?? at}>
                {at > 0 && <hr data-slot="thread-divider" />}
                {groupView(group)}
              </Fragment>
            ))}
          </div>
          {canReply && !posting && <SelectionQuote within={comments} onQuote={quote} />}
          {resolveError !== null && (
            <p role="alert" className="text-caption text-destructive">
              ✕ {thread.resolved ? "Not reopened" : "Not resolved"}: {resolveError}
            </p>
          )}
          {fieldShown ? (
            // Under a rule, lined up with the comments' text.
            <div data-slot="thread-reply" className="flex flex-col gap-1.5 border-t pt-3 pl-8.5">
              <CommentField
                ref={fieldRef}
                autoFocus={focusAsked > 0}
                aria-label={`Reply to the thread on ${threadPlace(thread)}`}
                value={reply}
                placeholder="Reply…"
                disabled={posting}
                formats={hostComments?.formats}
                suggest={suggestTool(
                  hostComments,
                  onHead ? covered : null,
                  thread.startLine !== null,
                )}
                aria-invalid={replyError !== null || undefined}
                onChange={setReply}
                onSubmitShortcut={() => void send()}
                onCancel={cancel}
              />
              {replyError !== null && (
                <p role="alert" className="text-caption text-destructive">
                  ✕ Not sent: {replyError} Your reply is still here; send it again when you're
                  ready.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <KeyHintLine
                  hints={[
                    { id: "submit", action: "reply" },
                    { id: "close", action: "cancel" },
                  ]}
                />
                <div className="ml-auto flex items-center gap-2">
                  <Button variant="ghost" size="sm" disabled={posting} onClick={cancel}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={reply.trim() === "" || posting}
                    onClick={() => void send()}
                  >
                    {posting ? "Sending…" : "Reply"}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            hasActions && (
              <div data-slot="thread-actions" className="flex items-center gap-2 pl-8.5">
                {canReply && (
                  // Looks like the field it opens: writing a reply, not an action like Resolve.
                  <button
                    type="button"
                    onClick={openField}
                    className="h-8 min-w-0 flex-1 cursor-text truncate rounded-md border border-input bg-background px-2.5 text-left text-ui text-muted-foreground hover:border-foreground/40"
                  >
                    Reply…
                  </button>
                )}
                {canResolve && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={resolving}
                    onClick={() => void toggleResolved()}
                    className={cn(!canReply && "ml-auto")}
                  >
                    {thread.resolved ? (
                      "Reopen"
                    ) : (
                      <>
                        <CheckIcon aria-hidden="true" />
                        Resolve
                      </>
                    )}
                  </Button>
                )}
              </div>
            )
          )}
        </>
      )}
    </CommentCard>
  );
};
