import {
  EyeIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
  type LucideIcon,
  PencilIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  type DiffLine,
  hunkIdOf,
  type PartId,
  type UnchangedCallers,
} from "../../../../src/domain/diff/index.ts";
import {
  type HostComments,
  HunkCard,
  type LineComment,
  type LineMark,
  type LinePlace,
  MechanicalHunk,
  PINNED,
  type PointLine,
} from "../../review/index.ts";
import { Toggle } from "../../ui/toggle.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import type { PartIndex } from "./model.ts";

export interface HunkDeps {
  readonly index: PartIndex;
  /** Uses outside the pull request of what a part changes, read from a local checkout. */
  readonly unchangedOf: (id: PartId) => readonly UnchangedCallers[];
  readonly commentsOf: (id: PartId) => readonly LineComment[];
  readonly openComment: { readonly partId: PartId; readonly place: LinePlace } | null;
  readonly onOpenComment: (id: PartId, place: LinePlace | null) => void;
  readonly onCancelComment?: (id: PartId, place: LinePlace) => void;
  /** Without it, comments are read-only: the analysis isn't complete. */
  readonly onComment?: (id: PartId, comment: LineComment) => void;
  /** Posts a comment on its own, now; without it, comments only go with the review. */
  readonly onCommentNow?: (id: PartId, comment: LineComment) => Promise<string | null>;
  /** Under a saved draft of a part, e.g. that the reviewer said it before. */
  readonly draftNote?: (
    id: PartId,
    comment: LineComment,
    edit: (body: string) => void,
  ) => ReactNode;
  /** Claude's point cards and links that go under a part's header. */
  readonly pointsOn: (id: PartId) => ReactNode;
  /** Claude's findings under the last of their lines. */
  readonly pointsAt: (id: PartId, place: LinePlace) => ReactNode;
  /** The lines of a part Claude's points rest on, by "side:line", each with its color. */
  readonly pointLinesOf: (id: PartId) => ReadonlyMap<string, PointLine> | undefined;
  /** The host's threads on a line of a part, shown under it. */
  readonly threadsAt: (id: PartId, place: LinePlace) => ReactNode;
  /** A file's threads its card can't put on a line, under "Earlier comments". */
  readonly earlierThreads: (path: string) => ReactNode;
  readonly openThreads: (path: string) => number;
  /** What the PR's host makes of a comment: the toolbar's formats, and a range's note and rules. */
  readonly hostComments?: HostComments;
  /** A part's calls into code the PR changes, by new-side line. */
  readonly marksOf: (id: PartId) => ReadonlyMap<number, readonly LineMark[]> | undefined;
  /** What Since your review says of a part's hunk; null in All, and for a new hunk. */
  readonly sinceOf?: (id: PartId) => SincePart | null;
}

/** What the lines of a changed hunk are read against: what the reviewer saw, or the base. */
export type Against = "review" | "base";

/** A hunk Since your review shows that the reviewer saw some or all of. */
export type SincePart =
  | {
      readonly kind: "seen";
      /** The hunk's first part, which carries its mark. */
      readonly first: boolean;
    }
  | {
      readonly kind: "changed";
      readonly first: boolean;
      readonly against: Against;
      /** The hunk's new side against the new side the reviewer saw. */
      readonly interdiff: readonly DiffLine[];
      readonly onAgainst: (against: Against) => void;
    };

const AGAINST: readonly { value: Against; label: string; Icon: LucideIcon }[] = [
  { value: "review", label: "Against your last review", Icon: HistoryIcon },
  { value: "base", label: "Against the base", Icon: GitCompareArrowsIcon },
];

/** Above a hunk the reviewer saw: seen, or the choice of what a changed one is read against. */
export const SinceRow = ({ since }: { readonly since: SincePart }) => (
  <div
    data-slot="since-row"
    className="flex h-8 items-center gap-2 border-b bg-diff-hunk-bg px-3 text-caption text-diff-hunk-fg"
  >
    {since.kind === "seen" ? (
      <span className="flex items-center gap-1.5">
        <EyeIcon aria-hidden="true" className="size-3.5" />
        Seen
      </span>
    ) : (
      <>
        <span className="flex items-center gap-1.5">
          <PencilIcon aria-hidden="true" className="size-3.5" />
          Changed
        </span>
        {/* The diff view switch's look: the same two-way choice, for the hunk. */}
        <fieldset className="flex items-center gap-0.5 rounded-md border border-input bg-background p-0.5">
          <legend className="sr-only">Read the hunk</legend>
          {AGAINST.map(({ value, label, Icon }) => (
            <Tooltip key={value}>
              <TooltipTrigger
                render={
                  <Toggle
                    size="sm"
                    className="h-6 min-w-6 px-1"
                    aria-label={label}
                    pressed={since.against === value}
                    onPressedChange={(pressed) => {
                      if (pressed) since.onAgainst(value);
                    }}
                  />
                }
              >
                <Icon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">{label}</TooltipContent>
            </Tooltip>
          ))}
        </fieldset>
      </>
    )}
  </div>
);

export const hunkAnchor = (id: PartId): string => `hunk-${id}`;

const markProps = (marks: ReadonlyMap<number, readonly LineMark[]> | undefined) =>
  marks === undefined ? {} : { marks };

/** One part on its file's card: a mechanical one collapsed with its proof, any other its lines. */
export const HunkView = ({ id, deps }: { readonly id: PartId; readonly deps: HunkDeps }) => {
  const [item] = deps.index.items([id]);
  if (item === undefined) return null;
  const { hunk, file, risk, proofs = [] } = item;
  const since = deps.sinceOf?.(id) ?? null;
  // Read against the last review, a changed hunk is one diff of its own, on its first part.
  const interdiff =
    since?.kind === "changed" && since.against === "review" ? since.interdiff : null;
  if (interdiff !== null && since?.first === false) return null;
  const row = since?.first === true ? <SinceRow since={since} /> : null;
  if (proofs.length > 0 && interdiff === null) {
    return (
      <div className={PINNED}>
        {row}
        <MechanicalHunk hunk={hunk} file={file} risk={risk} proofs={proofs} />
      </div>
    );
  }
  if (interdiff !== null) {
    const whole = file.hunks.find((one) => one.id === hunkIdOf(id)) ?? hunk;
    // Its lines aren't the PR's diff, so nothing is written on them: All and the base have that.
    return (
      <>
        {row}
        <HunkCard
          id={id}
          hunk={{ ...whole, lines: interdiff }}
          file={file}
          risk={risk}
          inFile
          threadsAt={(place) => (place.side === "new" ? deps.threadsAt(id, place) : null)}
          pointsAt={(place) => (place.side === "new" ? deps.pointsAt(id, place) : null)}
        />
      </>
    );
  }
  return (
    <>
      {row}
      <HunkCard
        id={id}
        hunk={hunk}
        file={file}
        risk={risk}
        unchanged={deps.unchangedOf(id)}
        inFile
        comments={deps.commentsOf(id)}
        openComment={deps.openComment?.partId === id ? deps.openComment.place : null}
        onOpenComment={deps.onOpenComment}
        {...(deps.onCancelComment === undefined ? {} : { onCancelComment: deps.onCancelComment })}
        onComment={deps.onComment}
        {...(deps.onCommentNow === undefined ? {} : { onCommentNow: deps.onCommentNow })}
        {...(deps.draftNote === undefined
          ? {}
          : {
              draftNote: (comment: LineComment, edit: (body: string) => void) =>
                deps.draftNote?.(id, comment, edit),
            })}
        afterHeader={deps.pointsOn(id)}
        {...(deps.pointLinesOf(id) === undefined ? {} : { pointLines: deps.pointLinesOf(id) })}
        threadsAt={(place) => deps.threadsAt(id, place)}
        pointsAt={(place) => deps.pointsAt(id, place)}
        hostComments={deps.hostComments}
        {...markProps(deps.marksOf(id))}
      />
    </>
  );
};
