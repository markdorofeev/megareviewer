import type { HunkId } from "../../../../src/domain/diff/index.ts";
import { useDiffView } from "../../lib/diff-view.ts";
import { DiffLine } from "./diff-line.tsx";
import type { ViewLine } from "./rows.ts";
import type { SyntaxToken } from "./syntax.ts";

export interface UnchangedLine {
  readonly oldNo: number;
  readonly newNo: number;
  readonly text: string;
  readonly tokens: readonly SyntaxToken[] | null;
}

/**
 * Unchanged lines opened from a fold, drawn as a hunk's context lines are, with both numbers. On a
 * file's card, which scrolls them sideways with the parts' lines.
 */
export const UnchangedLines = ({
  hunkId,
  lines,
}: {
  /** A hunk next to the lines, for their keys. */
  readonly hunkId: HunkId;
  readonly lines: readonly UnchangedLine[];
}) => {
  const split = useDiffView() === "split";
  if (lines.length === 0) return null;
  return (
    <div role="table" aria-label="Unchanged lines">
      <div className={split ? "w-full" : "w-max min-w-full"}>
        {lines.map(({ oldNo, newNo, text, tokens }) => {
          const line: ViewLine = {
            key: `${hunkId}:unchanged:${newNo}`,
            hunkId,
            kind: "context",
            oldNo,
            newNo,
            text,
            tokens,
            wordRanges: [],
            notes: [],
          };
          return split ? (
            <div
              key={newNo}
              data-slot="line-pair"
              className="grid grid-cols-2 divide-x divide-border *:min-w-0"
            >
              <DiffLine line={line} cellRole="cell" layout="split-old" wrap />
              <DiffLine line={line} cellRole="cell" layout="split-new" wrap />
            </div>
          ) : (
            <DiffLine key={newNo} line={line} cellRole="cell" />
          );
        })}
      </div>
    </div>
  );
};
