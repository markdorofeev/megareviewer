import { BugIcon } from "lucide-react";
import { Fragment, type MouseEvent, memo, type PointerEvent, type ReactNode } from "react";
import { POINT_TONE, type PointTone, SEVERITY_STATUS } from "../../lib/status.ts";
import { cn, cssVars } from "../../lib/utils.ts";
import type { CharRange } from "./intra-line.ts";
import type { LineKind, ViewLine } from "./rows.ts";
import type { SyntaxToken, SyntaxTokenType } from "./syntax.ts";

// A diff row is the hot path: thousands render at once, so it's plain elements with no primitives
// or context, memoized on its props.

export type Density = "compact" | "default" | "comfy";

/** Row height in pixels per density, matching the type scale's line heights. */
export const ROW_HEIGHT: Readonly<Record<Density, number>> = {
  compact: 18,
  default: 22,
  comfy: 24,
};

const DENSITY: Readonly<Record<Density, string>> = {
  compact: "text-code-compact",
  default: "text-code",
  comfy: "text-code-comfy",
};

/** Line numbers sit a step under the code's size, but in compact, where the code is that small. */
const GUTTER_SIZE: Readonly<Record<Density, string>> = {
  compact: "",
  default: "text-code-gutter",
  comfy: "text-code-gutter",
};

const KIND: Readonly<
  Record<
    LineKind,
    {
      readonly row: string;
      readonly gutter: string;
      readonly word: string;
      readonly marker: string;
      readonly label: string;
    }
  >
> = {
  add: {
    row: "bg-diff-add-bg",
    gutter: "bg-diff-add-gutter text-diff-add-fg",
    word: "bg-diff-add-word",
    marker: "+",
    label: "added",
  },
  del: {
    row: "bg-diff-del-bg",
    gutter: "bg-diff-del-gutter text-diff-del-fg",
    word: "bg-diff-del-word",
    marker: "−",
    label: "removed",
  },
  context: {
    row: "bg-background",
    gutter: "bg-diff-gutter-bg text-diff-gutter-fg",
    word: "",
    marker: " ",
    label: "unchanged",
  },
};

const SYNTAX: Readonly<Record<SyntaxTokenType, string>> = {
  keyword: "text-syntax-keyword",
  string: "text-syntax-string",
  function: "text-syntax-function",
  comment: "text-syntax-comment",
  number: "text-syntax-number",
  decorator: "text-syntax-decorator",
  attribute: "text-syntax-attribute",
};

interface Segment {
  readonly text: string;
  readonly type: SyntaxTokenType | null;
  readonly changed: boolean;
  /** Where the segment starts in the line's text. */
  readonly start: number;
}

/**
 * A range of a line's text that `render` wraps, such as a call that shows the code it runs. Marks
 * don't overlap.
 */
export interface LineMark extends CharRange {
  readonly render: (code: ReactNode) => ReactNode;
}

/**
 * Splits the tokens at the edges of the word ranges, so both can be styled at once, and at the
 * edges of `cuts`, such as marks, so a segment is in one or none.
 */
export const segments = (
  text: string,
  tokens: readonly SyntaxToken[] | null,
  ranges: readonly CharRange[],
  cuts: readonly CharRange[] = [],
): Segment[] => {
  const out: Segment[] = [];
  let offset = 0;
  for (const token of tokens ?? [{ text, type: null }]) {
    const end = offset + token.text.length;
    const cutAt = new Set([offset, end]);
    for (const range of [...ranges, ...cuts]) {
      if (range.start > offset && range.start < end) cutAt.add(range.start);
      if (range.end > offset && range.end < end) cutAt.add(range.end);
    }
    const edges = [...cutAt].sort((a, b) => a - b);
    for (let i = 0; i + 1 < edges.length; i++) {
      const start = edges[i] ?? offset;
      const stop = edges[i + 1] ?? end;
      out.push({
        text: text.slice(start, stop),
        type: token.type,
        changed: ranges.some((range) => range.start <= start && stop <= range.end),
        start,
      });
    }
    offset = end;
  }
  return out;
};

export type LineLayout = "unified" | "split-old" | "split-new";

// Spelled out because Tailwind only generates the classes it finds whole in the source. The mark
// is a pseudo-element rather than the cell's background so the landing can draw it down the lines.
/** What marks a line's number: one of Claude's points, or the tour's step the map was opened from. */
export type LineMarkKind = PointTone | "step";

const FINDING_MARK =
  "isolate font-medium text-finding before:absolute before:inset-0 before:-z-1 before:bg-finding-bg before:shadow-[inset_-3px_0_0_var(--finding)]";

const POINT_MARK: Readonly<Record<LineMarkKind, string>> = {
  blocking: FINDING_MARK,
  major: FINDING_MARK,
  minor: FINDING_MARK,
  mismatch:
    "isolate font-medium text-foreground before:absolute before:inset-0 before:-z-1 before:bg-muted before:shadow-[inset_-3px_0_0_var(--muted-foreground)]",
  step: "isolate font-medium text-primary before:absolute before:inset-0 before:-z-1 before:bg-ai-soft before:shadow-[inset_-3px_0_0_var(--primary)]",
};

const FLAG =
  "pointer-events-none absolute top-1/2 left-1 -translate-y-1/2 peer-hover/number:hidden peer-focus-visible/number:hidden";

export interface DiffLineProps {
  readonly line: ViewLine;
  /** The row's id, for the grid's aria-activedescendant. */
  readonly id?: string;
  readonly layout?: LineLayout;
  readonly density?: Density;
  readonly wrap?: boolean;
  readonly focused?: boolean;
  readonly selected?: boolean;
  /** A line an open comment box is on, marked by a bar at its edge. */
  readonly marked?: boolean;
  /**
   * A line one of Claude's points rests on: the number beside the code takes the mark's tint
   * and color, with a rail on its code side.
   */
  readonly pointKind?: LineMarkKind | null;
  /**
   * The point is landing: its place among those in view, and this line's among its lines, so its
   * mark draws down them and its wash passes over (globals.css).
   */
  readonly pointLanding?: PointLanding;
  /** Shows a comment button in the gutter on hover and focus. */
  readonly onComment?: (line: ViewLine) => void;
  /** A gutter click; shift-click extends the selection. */
  readonly onGutterClick?: (line: ViewLine, event: MouseEvent) => void;
  /**
   * Makes one side's line number a button in the tab order, e.g. "Comment on line 12", for
   * places without the grid's keyboard. It replaces the hover button.
   */
  /** "cell" inside a table, as on a part's card; "gridcell" inside the viewer's grid. */
  readonly cellRole?: "gridcell" | "cell";
  readonly numberButton?: {
    readonly side: "old" | "new";
    readonly label: string;
    readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
    /** The press a drag down the numbers begins with. */
    readonly onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  };
  /** Where a comment on the line goes, as "side:line": a selection of its code finds it by this. */
  readonly place?: string;
  /** Ranges of the code to wrap, e.g. calls; a new array each render re-renders the row. */
  readonly marks?: readonly LineMark[];
  /** A point's card is under this line: its severity's glyph in the marked number's cell, or a mismatch's bug. */
  readonly flag?: PointTone | null;
}

export interface PointLanding {
  readonly at: number;
  readonly line: number;
  readonly lines: number;
}

/** One line of a diff: the old and new numbers, the + / − marker, and the code. */
export const DiffLine = memo(function DiffLine({
  line,
  id,
  layout = "unified",
  density = "default",
  wrap = false,
  focused = false,
  selected = false,
  marked = false,
  pointKind = null,
  pointLanding,
  onComment,
  onGutterClick,
  numberButton,
  place,
  cellRole = "gridcell",
  marks = NO_MARKS,
  flag = null,
}: DiffLineProps) {
  const kind = KIND[line.kind];
  const number = line.newNo ?? line.oldNo;
  const markSide = layout === "split-old" ? "old" : "new";
  const showsFlag = (value: number, side: "old" | "new") =>
    side === markSide && flag !== null && value < 1000;
  const gutter = (value: number | null, side: "old" | "new") => (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the grid's ↑ and ↓, with shift, do the same.
    // biome-ignore lint/a11y/noStaticElementInteractions: a cell of the grid; only the grid clicks it.
    <span
      role={cellRole}
      onClick={onGutterClick === undefined ? undefined : (event) => onGutterClick(line, event)}
      data-point-mark={pointKind !== null && side === markSide ? pointKind : undefined}
      className={cn(
        "tabular relative w-12 shrink-0 select-none text-right",
        GUTTER_SIZE[density],
        // The number button takes the padding, so its fill reaches the cell's edges.
        numberButton?.side === side && value !== null ? "pr-0" : "pr-2",
        kind.gutter,
        pointKind !== null && side === markSide && POINT_MARK[pointKind],
        onGutterClick !== undefined && "cursor-pointer hover:text-foreground",
      )}
    >
      {numberButton?.side === side && value !== null ? (
        <button
          type="button"
          aria-label={numberButton.label}
          onClick={numberButton.onClick}
          onPointerDown={numberButton.onPointerDown}
          // As tall as a line of code: WCAG 2.5.8's inline exception, as for a link in a sentence.
          // Its number is at the top, beside a wrapped line's first row.
          data-inline-target
          className={cn(
            "peer/number flex h-full w-full cursor-pointer items-start justify-end pr-2 hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground focus-visible:-outline-offset-2",
            // A plus beside the number says a click comments; the cell fits it only up to four
            // digits, so from 10,000 the fill alone says it.
            value < 10_000 &&
              "before:mr-1 before:content-none before:text-muted-foreground hover:before:text-primary-foreground hover:before:content-['+'] focus-visible:before:text-primary-foreground focus-visible:before:content-['+']",
            // With the pointer elsewhere on the row, only the plus; a finding's bug has its place.
            value < 10_000 && !showsFlag(value, side) && "group-hover/line:before:content-['+']",
          )}
        >
          {value}
        </button>
      ) : (
        (value ?? "")
      )}
      {flag !== null &&
        value !== null &&
        showsFlag(value, side) &&
        // Gives way to the plus and the fill of the number under the mouse, where its color is lost.
        // A finding's is its severity's glyph, the one thing that says it with a single hue.
        (flag === "mismatch" ? (
          <BugIcon
            aria-hidden="true"
            data-slot="finding-flag"
            className={cn(FLAG, "size-3", POINT_TONE[flag].text)}
          />
        ) : (
          <span
            aria-hidden="true"
            data-slot="finding-flag"
            data-severity={flag}
            className={cn(FLAG, "text-kbd leading-none", POINT_TONE[flag].text)}
          >
            {SEVERITY_STATUS[flag].glyph}
          </span>
        ))}
      {side === "new" && onComment !== undefined && numberButton === undefined && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Comment on line ${number ?? ""}`}
          onClick={(event) => {
            event.stopPropagation();
            onComment(line);
          }}
          className="absolute top-0 left-0 hidden h-full w-5 items-center justify-center rounded-sm bg-primary text-primary-foreground group-hover/line:flex group-data-focused/line:flex"
        >
          <span aria-hidden="true">+</span>
        </button>
      )}
    </span>
  );

  return (
    <div
      role="row"
      id={id}
      aria-selected={selected || undefined}
      data-line={line.key}
      data-place={place}
      data-kind={line.kind}
      data-focused={focused || undefined}
      data-marked={marked || undefined}
      data-point={pointKind ?? undefined}
      data-point-line={pointLanding === undefined ? undefined : pointLanding.line}
      style={
        pointLanding === undefined
          ? undefined
          : cssVars({
              "--landing-i": pointLanding.at,
              "--point-line": pointLanding.line,
              "--point-lines": pointLanding.lines,
            })
      }
      className={cn(
        "group/line relative flex min-w-full font-code",
        DENSITY[density],
        kind.row,
        // A tint over the row's own, so a selected added line still reads as added.
        // Above the gutters, which are positioned and would paint over them otherwise.
        selected &&
          "before:pointer-events-none before:absolute before:inset-0 before:z-[1] before:bg-primary/15",
        (focused || marked) &&
          "after:pointer-events-none after:absolute after:inset-y-0 after:left-0 after:z-[1] after:w-[3px] after:bg-ring",
      )}
    >
      {layout !== "split-new" && gutter(line.oldNo, "old")}
      {layout !== "split-old" && gutter(line.newNo, "new")}
      <span
        aria-hidden="true"
        className={cn(
          "w-5 shrink-0 select-none text-center",
          line.kind === "add" && "text-diff-add-fg",
          line.kind === "del" && "text-diff-del-fg",
        )}
      >
        {kind.marker}
      </span>
      <span
        role={cellRole}
        data-slot="line-code"
        className={cn(
          "pr-4",
          wrap ? "min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere" : "whitespace-pre",
        )}
      >
        <span className="sr-only">{`${kind.label} line ${number ?? ""}: `}</span>
        {markedCode(
          segments(line.text, line.tokens, line.wordRanges, marks).map((segment) => ({
            start: segment.start,
            element: (
              <span
                key={segment.start}
                data-changed={segment.changed || undefined}
                className={cn(
                  segment.type !== null && SYNTAX[segment.type],
                  segment.changed && cn(kind.word, "rounded-sm"),
                )}
              >
                {segment.text}
              </span>
            ),
          })),
          marks,
        )}
        {line.notes.map((note) => (
          <span
            key={note}
            className="ml-2 rounded-sm border px-1 align-middle font-sans text-caption text-muted-foreground"
          >
            {note}
          </span>
        ))}
      </span>
    </div>
  );
});

const NO_MARKS: readonly LineMark[] = [];

/** A line's segments as elements, the runs inside a mark wrapped by its `render`. */
const markedCode = (
  elements: readonly { readonly start: number; readonly element: ReactNode }[],
  marks: readonly LineMark[],
): ReactNode[] => {
  if (marks.length === 0) return elements.map(({ element }) => element);
  const runs: { mark: LineMark | null; code: ReactNode[] }[] = [];
  for (const { start, element } of elements) {
    const mark = marks.find((one) => start >= one.start && start < one.end) ?? null;
    const last = runs.at(-1);
    if (mark !== null && last?.mark === mark) last.code.push(element);
    else runs.push({ mark, code: [element] });
  }
  return runs.flatMap(({ mark, code }) =>
    mark === null ? code : [<Fragment key={`mark-${mark.start}`}>{mark.render(code)}</Fragment>],
  );
};

/**
 * An empty stretch after a line, in its row's and its new number's colors, as if the line ran on:
 * room for a scrollbar drawn over the code.
 */
export const LineEnd = ({
  kind,
  className,
}: {
  readonly kind: LineKind;
  readonly className?: string;
}) => (
  <div
    aria-hidden="true"
    data-slot="line-end"
    data-kind={kind}
    className={cn("flex min-w-full", KIND[kind].row, className)}
  >
    <span className={cn("w-12 shrink-0", KIND[kind].gutter)} />
  </div>
);

/** An empty half of a split row, beside a line the other side doesn't have. */
export const EmptyHalf = ({ density = "default" }: { readonly density?: Density }) => (
  <div
    aria-hidden="true"
    className={cn("flex min-w-full bg-surface-subtle font-code", DENSITY[density])}
  >
    <span className="w-12 shrink-0 bg-diff-gutter-bg" />
    <span className="flex-1">{" "}</span>
  </div>
);
