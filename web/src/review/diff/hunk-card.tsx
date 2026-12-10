import {
  Fragment,
  type MouseEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DiffLine as DomainLine,
  FileChange,
  Hunk,
  MechanicalProof,
  PartId,
  UnchangedCallers,
} from "../../../../src/domain/diff/index.ts";
import { parseBody, type RiskAssessment } from "../../../../src/domain/review/index.ts";
import { type DiffView, useDiffView } from "../../lib/diff-view.ts";
import { RISK_STATUS } from "../../lib/status.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { StatusBadge } from "../../ui/status-badge.tsx";
import { CommentField, type CommentFieldHandle } from "../editor/comment-field.tsx";
import { type HostComments, suggestTool } from "../editor/host-comments.ts";
import { KeyHintLine } from "../shell/key-hint.tsx";
import {
  CHIP,
  CommentCard,
  lineRef,
  RefChip,
  SuggestionDiff,
  ThreadBody,
} from "../thread/index.ts";
import {
  DiffLine,
  EmptyHalf,
  type LineLayout,
  type LineMark,
  type LineMarkKind,
  type PointLanding,
} from "./diff-line.tsx";
import { FilePath, FileStatusChip, UnchangedUses } from "./file-path.tsx";
import { languageOf } from "./languages.ts";
import { hunkLocation, lineCounts } from "./lines.ts";
import { pairLines, type ViewLine, viewLines } from "./rows.ts";
import { useHunkTokens, useNearViewport } from "./syntax.ts";

/**
 * Where a comment on a hunk goes: a head-side ("new") or base-side ("old") line, or the lines from
 * `startLine` to `line`.
 */
export interface LinePlace {
  readonly side: "new" | "old";
  readonly line: number;
  readonly startLine?: number;
}

/** A comment the reviewer is writing on lines of this hunk. */
export interface LineComment extends LinePlace {
  readonly body: string;
  /** The lines that replace the commented ones. */
  readonly suggestion?: readonly string[];
}

/** Comments go on a deleted line's old number, and on any other line's new one. */
export const commentPlace = (
  line: Pick<DomainLine, "kind" | "oldLine" | "newLine">,
): LinePlace | null =>
  line.kind === "del"
    ? line.oldLine === null
      ? null
      : { side: "old", line: line.oldLine }
    : line.newLine === null
      ? null
      : { side: "new", line: line.newLine };

const placeOf = (line: ViewLine): LinePlace | null =>
  commentPlace({ kind: line.kind, oldLine: line.oldNo, newLine: line.newNo });

/**
 * Keeps a row that isn't a line, such as a divider or a button, at the visible width of a file
 * card's lines, which scroll sideways together inside an `@container`.
 */
export const PINNED = "sticky left-0 w-[100cqw]";

/**
 * A point's card under its lines starts at the bar on their numbers, which is its left edge; the
 * card sets where: side by side, in the half of the line's side.
 */
export const POINT_INSET = "pr-3 pl-(--code-inset)";

/** A comment or thread under a line starts so its bar, 7 px inside its edge, is on the lines' bar. */
export const CODE_INSET = "pr-3 pl-[calc(var(--code-inset)_-_7px)]";

/** Whether a file's lines show side by side: an added or deleted file has no other side to show. */
export const sideBySide = (view: DiffView, file: Pick<FileChange, "status">): boolean =>
  view === "split" && file.status !== "added" && file.status !== "deleted";

/** A hunk to show, with its file and risk; a mechanical one has proofs and shows collapsed. */
export interface HunkItem {
  readonly hunk: Hunk;
  readonly file: FileChange;
  readonly risk: RiskAssessment;
  readonly proofs?: readonly MechanicalProof[];
}

/** A line's place as its row and its points name it: "side:line". */
const placeKey = (place: LinePlace) => `${place.side}:${place.line}`;

const samePlace = (a: LinePlace, b: LinePlace) => a.side === b.side && a.line === b.line;

const placeLabel = (place: LinePlace) =>
  place.startLine === undefined
    ? `Comment on ${place.side === "old" ? "old " : ""}line ${place.line}`
    : `Comment on ${place.side === "old" ? "old " : ""}lines ${place.startLine}–${place.line}`;

/** The new-side text of lines `start` to `end` that a hunk shows, or null if it misses one. */
const linesShown = (hunk: Hunk, start: number, end: number): readonly string[] | null => {
  const texts = new Map(
    hunk.lines.flatMap((line) =>
      line.kind !== "del" && line.newLine !== null ? [[line.newLine, line.text] as const] : [],
    ),
  );
  const lines: string[] = [];
  for (let at = start; at <= end; at += 1) {
    const text = texts.get(at);
    if (text === undefined) return null;
    lines.push(text);
  }
  return lines;
};

const NO_MARKS: readonly LineMark[] = [];

export interface HunkCardProps {
  /** The part this card shows, which its callbacks name; the hunk's ID when it isn't split. */
  readonly id?: PartId;
  readonly hunk: Hunk;
  readonly file: FileChange;
  readonly risk: RiskAssessment | null;
  readonly proofs?: readonly MechanicalProof[];
  readonly highlighted?: boolean;
  /** Scrolls the card into view and focuses it. */
  readonly focused?: boolean;
  /** Shows this many lines at first, with a button for the rest. */
  readonly lineLimit?: number;
  /** Uses outside the pull request of the definitions this part changes. */
  readonly unchanged?: readonly UnchangedCallers[];
  /** The reviewer's comments on this hunk's lines; without `onComment` they're read-only. */
  readonly comments?: readonly LineComment[];
  /** The line whose comment box is open and focused, if it's in this hunk. */
  readonly openComment?: LinePlace | null;
  readonly onOpenComment?: (id: PartId, place: LinePlace | null) => void;
  /** Told when the box is cancelled, after it put back its draft, to undo what opened it. */
  readonly onCancelComment?: (id: PartId, place: LinePlace) => void;
  readonly onComment?: (id: PartId, comment: LineComment) => void;
  /**
   * Posts a comment on its own, now, rather than with the review: an error message, or null once
   * it's posted. Without it, comments only go with the review.
   */
  readonly onCommentNow?: (id: PartId, comment: LineComment) => Promise<string | null>;
  /**
   * Under a saved draft the reviewer can still edit, e.g. that they said it before; `edit` replaces
   * the draft's text.
   */
  readonly draftNote?: (comment: LineComment, edit: (body: string) => void) => ReactNode;
  /** Shown between the header and the lines, e.g. the points on none of its lines. */
  readonly afterHeader?: ReactNode;
  /** The host's threads on a line, shown under it. */
  readonly threadsAt?: (place: LinePlace) => ReactNode;
  /** What the PR's host makes of a comment: the toolbar's formats, and a range's note and rules. */
  readonly hostComments?: HostComments;
  /**
   * One of several parts on a file's card, which names the file: the header shows only a proof,
   * and the part shows no risk of its own.
   */
  readonly inFile?: boolean;
  /** Ranges of the code to wrap, e.g. calls, by new-side line number. */
  readonly marks?: ReadonlyMap<number, readonly LineMark[]>;
  /** Lines one of Claude's points rests on, by "side:line", each with its kind. */
  readonly pointLines?: ReadonlyMap<string, PointLine>;
  /** Claude's findings under the last of their lines. */
  readonly pointsAt?: (place: LinePlace) => ReactNode;
}

/** A line a point rests on: the tone that wins there, and how the line lands when it does. */
export interface PointLine {
  readonly kind: LineMarkKind;
  readonly landing?: PointLanding;
}

/** One hunk, or one part of a split hunk: its file, place and risk when alone, and its lines. */
export const HunkCard = memo(function HunkCard({
  id: givenId,
  hunk,
  file,
  risk,
  proofs = [],
  highlighted = false,
  focused = false,
  lineLimit,
  unchanged = [],
  comments = [],
  openComment = null,
  onOpenComment,
  onCancelComment,
  onComment,
  onCommentNow,
  draftNote,
  afterHeader,
  threadsAt,
  hostComments,
  inFile = false,
  marks,
  pointLines,
  pointsAt,
}: HunkCardProps) {
  const id = givenId ?? hunk.id;
  const split = sideBySide(useDiffView(), file);
  const ref = useRef<HTMLElement>(null);
  const [showAll, setShowAll] = useState(false);
  // Far from the viewport a card isn't highlighted yet, so a long PR opens fast.
  const near = useNearViewport(ref);
  const tokens = useHunkTokens(hunk, file, near);
  const lines = useMemo(() => viewLines(hunk, tokens), [hunk, tokens]);
  const shown =
    lineLimit === undefined || showAll || lines.length <= lineLimit
      ? lines
      : lines.slice(0, lineLimit);

  useEffect(() => {
    const card = ref.current;
    if (!focused || card === null || card.contains(document.activeElement)) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "start" });
  }, [focused]);

  const counts = lineCounts(hunk);
  const header = !inFile || proofs.length > 0;
  const commentable = onOpenComment !== undefined && onComment !== undefined;
  /**
   * Opens the comment box on a line, or closes it when it was open there. ⇧ extends the open
   * comment into a range on the same side.
   */
  const toggleComment = (place: LinePlace, extend: boolean) => {
    const from = openComment;
    if (from !== null && from.side === place.side && from.line === place.line) {
      onOpenComment?.(id, null);
      return;
    }
    if (extend && from !== null && from.side === place.side) {
      const first = Math.min(from.startLine ?? from.line, place.line);
      const last = Math.max(from.line, place.line);
      onOpenComment?.(id, { side: place.side, line: last, startLine: first });
      return;
    }
    onOpenComment?.(id, place);
  };
  /** A drag down the numbers: the line it began on and the one it's at, on one side. */
  const [drag, setDrag] = useState<{ readonly from: LinePlace; readonly to: number } | null>(null);
  const dragged: LinePlace | null =
    drag === null || drag.to === drag.from.line
      ? null
      : {
          side: drag.from.side,
          startLine: Math.min(drag.from.line, drag.to),
          line: Math.max(drag.from.line, drag.to),
        };
  const startDrag = (place: LinePlace, event: PointerEvent) => {
    // A finger's drag scrolls.
    if (event.button !== 0 || event.shiftKey || event.pointerType === "touch") return;
    setDrag({ from: place, to: place.line });
  };
  const dragOver = (event: PointerEvent) => {
    if (drag === null || !(event.target instanceof Element)) return;
    const key = event.target.closest<HTMLElement>("[data-place]")?.dataset.place;
    const over = lines.map(placeOf).find((one) => one !== null && placeKey(one) === key);
    if (over?.side === drag.from.side) setDrag({ ...drag, to: over.line });
  };
  const endDrag = useRef(() => {});
  endDrag.current = () => {
    setDrag(null);
    if (dragged !== null) onOpenComment?.(id, dragged);
  };
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const end = () => endDrag.current();
    const cancel = () => setDrag(null);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [dragging]);
  const markedPlace = dragged ?? (onComment === undefined ? null : openComment);
  const selectInHalf = (event: PointerEvent<HTMLElement>) => {
    const half =
      event.target instanceof Element ? event.target.closest("[data-slot=line-pair] > *") : null;
    if (half === null) delete event.currentTarget.dataset.select;
    else
      event.currentTarget.dataset.select =
        half === half.parentElement?.firstElementChild ? "old" : "new";
  };
  /**
   * A line's code. Side by side, a context line is in both halves, and only the half its comment
   * goes on takes the number button, the point's mark and the calls.
   */
  const lineRow = (line: ViewLine, layout: LineLayout) => {
    const place = placeOf(line);
    const holds =
      layout === "unified" ||
      (place !== null && (place.side === "old") === (layout === "split-old"));
    const key = place === null ? null : placeKey(place);
    const point = !holds || key === null ? undefined : pointLines?.get(key);
    return (
      <DiffLine
        line={line}
        cellRole="cell"
        layout={layout}
        wrap={layout !== "unified"}
        pointKind={point?.kind ?? null}
        {...(point?.landing === undefined ? {} : { pointLanding: point.landing })}
        marks={
          (!holds || line.kind === "del" || line.newNo === null
            ? undefined
            : marks?.get(line.newNo)) ?? NO_MARKS
        }
        marked={
          holds &&
          place !== null &&
          markedPlace !== null &&
          markedPlace.side === place.side &&
          place.line >= (markedPlace.startLine ?? markedPlace.line) &&
          place.line <= markedPlace.line
        }
        {...(place === null || key === null || !commentable
          ? {}
          : {
              place: key,
              ...(holds
                ? {
                    numberButton: {
                      side: place.side,
                      label: placeLabel(place),
                      onClick: (event: MouseEvent<HTMLButtonElement>) =>
                        toggleComment(place, event.shiftKey),
                      onPointerDown: (event: PointerEvent<HTMLButtonElement>) =>
                        startDrag(place, event),
                    },
                  }
                : {}),
            })}
      />
    );
  };
  /** What goes under a line: Claude's points, the reviewer's comment and the host's threads. */
  const underLine = (line: ViewLine) => {
    const place = placeOf(line);
    if (place === null) return null;
    const comment = comments.find((one) => samePlace(one, place));
    const open = openComment !== null && samePlace(openComment, place);
    const commentAt = open ? openComment : comment;
    const threads = threadsAt?.(place) ?? null;
    const points = pointsAt?.(place) ?? null;
    const commenting =
      commentAt != null && (comment !== undefined || (open && onComment !== undefined));
    if (points === null && !commenting && threads === null) return null;
    const under = (
      <>
        {points}
        {commenting && (
          <CommentRow
            place={commentAt}
            comment={comment}
            editing={open && onComment !== undefined}
            shown={(start, end) => linesShown(hunk, start, end)}
            language={languageOf(file)}
            hostComments={hostComments}
            fileName={file.path.split("/").at(-1) ?? file.path}
            onChange={
              onComment === undefined
                ? undefined
                : (next) =>
                    onComment(id, {
                      side: commentAt.side,
                      line: commentAt.line,
                      ...(commentAt.startLine === undefined
                        ? {}
                        : { startLine: commentAt.startLine }),
                      ...next,
                    })
            }
            onEdit={() =>
              onOpenComment?.(id, {
                side: commentAt.side,
                line: commentAt.line,
                ...(commentAt.startLine === undefined ? {} : { startLine: commentAt.startLine }),
              })
            }
            onDone={() => onOpenComment?.(id, null)}
            onCancel={() => onCancelComment?.(id, commentAt)}
            {...(onCommentNow === undefined
              ? {}
              : {
                  onPostNow: (draft: CommentDraft) =>
                    onCommentNow(id, {
                      side: commentAt.side,
                      line: commentAt.line,
                      ...(commentAt.startLine === undefined
                        ? {}
                        : { startLine: commentAt.startLine }),
                      ...draft,
                    }),
                })}
            pinned={inFile}
            {...(draftNote === undefined || comment === undefined || onComment === undefined
              ? {}
              : {
                  note: draftNote(comment, (body) => onComment(id, { ...comment, body })),
                })}
          />
        )}
        {threads !== null && (
          <div
            role="row"
            data-slot="line-threads"
            className={cn(CODE_INSET, "py-2 font-sans", inFile && PINNED)}
          >
            <div role="cell" className="flex max-w-3xl flex-col gap-2">
              {threads}
            </div>
          </div>
        )}
      </>
    );
    return split && place.side === "new" ? (
      <div className="contents [--code-inset:var(--code-inset-new)]">{under}</div>
    ) : (
      under
    );
  };
  return (
    <section
      ref={ref}
      data-slot="hunk-card"
      data-part={id}
      data-risk={risk?.riskClass}
      data-highlighted={highlighted || undefined}
      className={cn(
        "relative scroll-mt-24 bg-card -outline-offset-2",
        // Where the 3 px bar on a number's code side starts: the number cells are 50 px, one to a
        // half side by side and two unified.
        split
          ? "[--code-inset:calc(--spacing(12.5)_-_3px)] [--code-inset-new:calc(50%_+_--spacing(12.5)_-_3px)]"
          : "[--code-inset:calc(--spacing(25)_-_3px)]",
        !inFile && "overflow-hidden rounded-lg border",
        // The code of a point the reviewer went to: a ring, leaving the rows' background the diff's.
        highlighted && "shadow-[inset_0_0_0_2px_var(--ring)]",
      )}
      aria-label={`${file.path}, ${hunkLocation(hunk)}`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a card is focused to select its hunk.
      tabIndex={0}
    >
      {header && (
        <header
          data-slot="hunk-header"
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-surface-subtle px-3 py-1.5",
            inFile && PINNED,
          )}
        >
          {!inFile && (
            <>
              <FilePath file={file} status={file.status} />
              <FileStatusChip status={file.status} />
              {hunk.sectionHeading !== null && (
                <code className="font-mono text-code-compact text-diff-hunk-fg">
                  {hunk.sectionHeading}
                </code>
              )}
              <span className="tabular font-mono text-code-compact">
                <span className="text-diff-add-fg">+{counts.added}</span>{" "}
                <span className="text-diff-del-fg">−{counts.deleted}</span>
              </span>
            </>
          )}
          {proofs.map((proof) => (
            <span key={proof.kind} className="text-caption text-review-approved">
              <span aria-hidden="true">✓ </span>
              {proof.detail}
            </span>
          ))}
          {!inFile && risk !== null && risk.riskClass !== "contract" && (
            <span className="ml-auto" title={risk.reason === "" ? undefined : risk.reason}>
              <StatusBadge status={RISK_STATUS[risk.riskClass]} />
              {risk.reason !== "" && <span className="sr-only">: {risk.reason}</span>}
            </span>
          )}
        </header>
      )}
      {(unchanged.length > 0 || afterHeader != null) && (
        <div className={cn(inFile && PINNED)}>
          {unchanged.map((one) => (
            <UnchangedUses key={one.symbol} callers={one} named={unchanged.length > 1} />
          ))}
          {afterHeader}
        </div>
      )}
      <div
        role="table"
        aria-label="Lines"
        // On a file's card the card scrolls its lines sideways, all of them together.
        // Off screen, the lines are as tall as they will be, so the scrollbar doesn't jump.
        style={{ containIntrinsicSize: `auto ${shown.length * 20}px` }}
        onPointerOver={dragging ? dragOver : undefined}
        // A selection side by side stays in the half it starts in, so copied code is one side's.
        onPointerDown={split ? selectInHalf : undefined}
        className={cn(
          "[content-visibility:auto]",
          !inFile && "overflow-x-auto",
          "data-[select=old]:[&_[data-slot=line-pair]>:last-child]:select-none data-[select=new]:[&_[data-slot=line-pair]>:first-child]:select-none",
        )}
      >
        <div className={split ? "w-full" : "w-max min-w-full"}>
          {split
            ? pairLines(shown).map((row) => (
                <Fragment key={row.key}>
                  <div
                    data-slot="line-pair"
                    className="grid grid-cols-2 divide-x divide-border *:min-w-0"
                  >
                    {row.old === null ? <EmptyHalf /> : lineRow(row.old, "split-old")}
                    {row.new === null ? <EmptyHalf /> : lineRow(row.new, "split-new")}
                  </div>
                  {row.old !== null && underLine(row.old)}
                  {row.new !== null && row.new !== row.old && underLine(row.new)}
                </Fragment>
              ))
            : shown.map((line) => (
                <Fragment key={line.key}>
                  {lineRow(line, "unified")}
                  {underLine(line)}
                </Fragment>
              ))}
        </div>
      </div>
      {shown.length < lines.length && (
        <div className={cn("border-t p-2", inFile && PINNED)}>
          <Button variant="outline" size="sm" onClick={() => setShowAll(true)}>
            Show all {lines.length} lines
          </Button>
        </div>
      )}
    </section>
  );
});

/** What the comment box keeps: the text, and suggested lines from before the box lost its toggle. */
type CommentDraft = Pick<LineComment, "body" | "suggestion">;

/**
 * A draft under a line. While editing, its text saves as it's typed and Cancel restores it as it
 * was when the box opened; once saved, it reads as its comment will.
 */
const CommentRow = ({
  place,
  comment,
  editing,
  shown,
  language,
  hostComments,
  fileName,
  onChange,
  onEdit,
  onDone,
  onCancel,
  onPostNow,
  pinned,
  note,
}: {
  readonly place: LinePlace;
  readonly comment: LineComment | undefined;
  readonly editing: boolean;
  /** The text of head-side lines the hunk shows, that a suggestion would replace. */
  readonly shown: (start: number, end: number) => readonly string[] | null;
  readonly language: string | null;
  readonly hostComments: HostComments | undefined;
  /** The file's name, without its directories, for the box's header. */
  readonly fileName: string;
  readonly onChange?: (draft: CommentDraft) => void;
  readonly onEdit: () => void;
  readonly onDone: () => void;
  readonly onCancel?: () => void;
  /** Posts the draft on its own, now: an error message, or null once it's posted. */
  readonly onPostNow?: (draft: CommentDraft) => Promise<string | null>;
  /** On a file's card, where the lines scroll sideways and the box stays in view. */
  readonly pinned: boolean;
  /** Under the saved draft's text, before its buttons. */
  readonly note?: ReactNode;
}) => {
  const row = useRef<HTMLDivElement>(null);
  const field = useRef<CommentFieldHandle>(null);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  useEffect(() => {
    if (editing) {
      field.current?.focus();
      return;
    }
    setPostError(null);
  }, [editing]);
  const label = placeLabel(place);
  const body = comment?.body ?? "";
  const suggestion = comment?.suggestion;
  const draft: CommentDraft = {
    body,
    ...(suggestion === undefined ? {} : { suggestion }),
  };
  // The draft as it was when the box opened, which Cancel puts back.
  const opened = useRef<CommentDraft | null>(null);
  if (!editing) opened.current = null;
  else if (opened.current === null) opened.current = draft;
  const startingLines =
    place.side === "new" ? shown(place.startLine ?? place.line, place.line) : null;
  const range = place.startLine === undefined ? null : `Lines ${place.startLine}–${place.line}`;

  /** The focus goes back to the card the box was on, which takes the page's keys. */
  const leave = () =>
    row.current?.closest<HTMLElement>("[data-slot=hunk-card]")?.focus({ preventScroll: true });
  const discard = () => onChange?.({ body: "" });
  // The text is saved as it's typed, so closing keeps it; a draft with nothing to say goes.
  const close = () => {
    leave();
    if (body.trim() === "" && suggestion === undefined) onChange?.({ body: "" });
    onDone();
  };
  /** Posted, the draft goes: it's a thread on the host now. A failure keeps the text. */
  const postNow = async () => {
    if (onPostNow === undefined || posting || body.trim() === "") return;
    setPosting(true);
    setPostError(null);
    const error = await onPostNow(draft);
    setPosting(false);
    if (error !== null) {
      setPostError(error);
      return;
    }
    leave();
    onChange?.({ body: "" });
    onDone();
  };
  const cancel = () => {
    leave();
    const before = opened.current;
    onChange?.(
      before === null || (before.body.trim() === "" && before.suggestion === undefined)
        ? { body: "" }
        : before,
    );
    onCancel?.();
    onDone();
  };

  const preview = (lines: readonly string[]) => (
    <SuggestionDiff
      title="Suggested change"
      removed={startingLines}
      added={lines}
      language={language}
    />
  );

  return (
    <div
      ref={row}
      role="row"
      data-slot="line-comment"
      data-editing={editing || undefined}
      className={cn(CODE_INSET, "py-2 font-sans", pinned && PINNED)}
    >
      <CommentCard
        role="cell"
        state="draft"
        className="flex max-w-3xl flex-col gap-2"
        onKeyDown={
          editing
            ? (event) => {
                // ⌘↵ adds it from anywhere in the box; the field handles its own.
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  if (event.defaultPrevented) return;
                  event.preventDefault();
                  close();
                  return;
                }
                // Esc closes the box without leaving the page's view.
                if (event.key !== "Escape") return;
                event.stopPropagation();
                cancel();
              }
            : undefined
        }
      >
        {!editing ? (
          <>
            <header className="flex flex-wrap items-center gap-2">
              <span className="sr-only">{label}: </span>
              <span className={cn(CHIP, "border-border bg-muted text-muted-foreground")}>
                {onChange === undefined
                  ? "Posted with your review"
                  : "Draft · posts when you submit the review"}
              </span>
              {range !== null && (
                <span className="text-caption text-muted-foreground">{range}</span>
              )}
            </header>
            {body.trim() !== "" && (
              <ThreadBody blocks={parseBody(body).blocks} suggestion={preview} />
            )}
            {suggestion !== undefined && preview(suggestion)}
            {onChange !== undefined && note}
            {onChange !== undefined && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={onEdit}>
                  Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={discard}>
                  Discard
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-muted-foreground">
              Commenting on <RefChip>{fileName}</RefChip>
              {place.startLine === undefined ? "line" : "lines"}{" "}
              <RefChip>{lineRef(place.side, place.startLine ?? null, place.line)}</RefChip>
              {hostComments?.rangeNote !== undefined && place.startLine !== undefined && (
                <span>{hostComments.rangeNote}</span>
              )}
            </p>
            <CommentField
              ref={field}
              autoFocus
              aria-label={label}
              placeholder="Leave a comment"
              value={body}
              formats={hostComments?.formats}
              suggest={suggestTool(hostComments, startingLines, place.startLine !== undefined)}
              onChange={(next) => onChange?.({ ...draft, body: next })}
              onSubmitShortcut={close}
            />
            <div className="flex flex-wrap items-center gap-2">
              <KeyHintLine
                hints={[
                  { id: "submit", action: "add to review" },
                  { id: "close", action: "cancel" },
                ]}
              />
              <div className="ml-auto flex items-center gap-2">
                <Button variant="ghost" size="sm" disabled={posting} onClick={cancel}>
                  Cancel
                </Button>
                {onPostNow !== undefined && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={posting || body.trim() === ""}
                    onClick={() => void postNow()}
                  >
                    {posting ? "Posting…" : "Comment now"}
                  </Button>
                )}
                <Button size="sm" disabled={posting} onClick={close}>
                  Add to review
                </Button>
              </div>
            </div>
            {postError !== null && (
              <p role="alert" className="text-caption text-destructive">
                ✕ Not posted: {postError} Your comment is still here.
              </p>
            )}
          </>
        )}
      </CommentCard>
    </div>
  );
};
