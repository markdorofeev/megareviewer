import { createHash } from "node:crypto";
import type { DescribedChange } from "../src/application/ports/index.ts";
import type { FakeClone, PullRequestFixture } from "../src/application/testing/index.ts";
import { Sha, type Ticket } from "../src/domain/review/index.ts";

/** A case's repository history, which its run reads from a clone with the base commit. */
export interface CaseHistory {
  /** Newest first. */
  readonly changes: readonly DescribedChange[];
  /** Per path at the base commit, each line's commits, the one that last wrote it first. */
  readonly lines: Readonly<Record<string, Readonly<Record<number, readonly Sha[]>>>>;
  /** What Jira has for the changes' ticket keys, beside the PR's own tickets. */
  readonly tickets: readonly Ticket[];
}

export const cloneOf = (history: CaseHistory, baseSha: string): FakeClone => ({
  commits: [Sha.parse(baseSha)],
  lines: history.lines,
  changes: history.changes,
});

const lineCount = (content: string): number => content.split("\n").length;

/**
 * A history that says nothing: every line of each base file written by one change of its own, an
 * "Add <path>" with no ticket. What `--with-history` gives a case without one, so a run measures the
 * noise of having history at all.
 */
export const plainHistory = (fixture: PullRequestFixture): CaseHistory => {
  const paths = Object.keys(fixture.baseFiles).sort();
  const commitOf = (path: string) =>
    Sha.parse(createHash("sha1").update(`${fixture.name}:${path}`).digest("hex"));
  return {
    changes: paths.map((path, at) => ({
      commit: commitOf(path),
      mergedAt: new Date(Date.UTC(2025, 0, 1 + at)).toISOString(),
      pullRequest: null,
      subject: `Add ${path}`,
      ticketKeys: [],
    })),
    lines: Object.fromEntries(
      paths.map((path) => {
        const commit = commitOf(path);
        const count = lineCount(fixture.baseFiles[path] ?? "");
        return [
          path,
          Object.fromEntries(Array.from({ length: count }, (_, at) => [at + 1, [commit]])),
        ];
      }),
    ),
    tickets: [],
  };
};
