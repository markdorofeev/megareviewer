import type { FileChange, Hunk, HunkId } from "../../../../src/domain/diff/index.ts";
import { FilePath, HunkCard, languageOf } from "../../review/index.ts";

/** A gone hunk's file as the card needs it: its path, the one hunk, nothing to open around it. */
const fileOf = (hunk: Hunk): FileChange => ({
  path: hunk.path,
  oldPath: null,
  status: "modified",
  binary: false,
  oldMode: null,
  newMode: null,
  language: languageOf({ path: hunk.path, language: null }),
  hunks: [hunk],
  additions: hunk.lines.filter((line) => line.kind === "add").length,
  deletions: hunk.lines.filter((line) => line.kind === "del").length,
});

/** Where a gone hunk is on the page, for a fix check that rests on the lines in its place. */
export const goneAnchor = (id: HunkId): string => `gone-${id}`;

/**
 * What closes Since your review: the hunks of the last review none of whose lines is in the PR
 * now, each its file and the lines it had, read-only. The author took them back.
 */
export const GoneHunks = ({ hunks }: { readonly hunks: readonly Hunk[] }) =>
  hunks.length === 0 ? null : (
    <section aria-labelledby="gone-hunks" data-slot="gone-hunks" className="flex flex-col gap-2">
      <h2 id="gone-hunks" className="text-caption font-medium text-muted-foreground">
        Gone since your review
      </h2>
      {hunks.map((hunk) => {
        const file = fileOf(hunk);
        return (
          <section
            key={hunk.id}
            id={goneAnchor(hunk.id)}
            aria-label={hunk.path}
            data-slot="gone-hunk"
            className="rounded-lg border bg-card"
          >
            <header className="flex items-center gap-3 rounded-t-lg border-b px-3 py-2">
              <FilePath file={file} className="min-w-0 flex-1" />
            </header>
            <div className="overflow-x-auto rounded-b-lg">
              <HunkCard hunk={hunk} file={file} risk={null} inFile />
            </div>
          </section>
        );
      })}
    </section>
  );
