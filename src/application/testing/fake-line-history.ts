import type { OldLineRange } from "../../domain/history/index.ts";
import type { Sha } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  DescribedChange,
  GitError,
  LineHistorySource,
  LineHistorySources,
} from "../ports/index.ts";

/** A clone as the fake reads it. */
export interface FakeClone {
  readonly shallow?: boolean;
  /** git can't be started in it. */
  readonly noGit?: boolean;
  /** The commits it has; the base commit must be among them to be read. */
  readonly commits: readonly Sha[];
  /** Per path at the base commit, each line's commits, the one that last wrote it first. */
  readonly lines: Readonly<Record<string, Readonly<Record<number, readonly Sha[]>>>>;
  /** Every past change it can describe, newest first. */
  readonly changes: readonly DescribedChange[];
  /** Paths whose git fails. */
  readonly failing?: readonly string[];
  /** Paths whose git runs until it's stopped. */
  readonly slow?: readonly string[];
}

/** What the fake was asked, in order. */
export interface FakeHistoryCall {
  readonly method: "check" | "origins" | "changes" | "describe";
  readonly dir: string;
  readonly path?: string;
  readonly commits?: readonly Sha[];
}

const linesOf = (ranges: readonly OldLineRange[]): number[] =>
  ranges.flatMap(({ first, last }) =>
    Array.from({ length: last - first + 1 }, (_, at) => first + at),
  );

/** Line history read from clones described in memory. */
export class FakeLineHistory implements LineHistorySources {
  readonly calls: FakeHistoryCall[] = [];
  private readonly clones: Readonly<Record<string, FakeClone>>;

  constructor(clones: Readonly<Record<string, FakeClone>> = {}) {
    this.clones = clones;
  }

  /** The calls that read git, `check` left out. */
  get reads(): FakeHistoryCall[] {
    return this.calls.filter((call) => call.method !== "check");
  }

  at(dir: string, signal: AbortSignal): LineHistorySource {
    const clone = this.clones[dir];
    let processes = 0;
    const call = async <T>(
      record: FakeHistoryCall,
      work: (clone: FakeClone) => Result<T, GitError>,
    ): Promise<Result<T, GitError>> => {
      this.calls.push(record);
      processes += 1;
      if (clone === undefined) return err({ kind: "failed", message: `${dir} isn't a clone` });
      if (clone.noGit === true)
        return err({ kind: "git-missing", message: "git couldn't be started" });
      if (record.path !== undefined && clone.slow?.includes(record.path) === true) {
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      if (signal.aborted) return err({ kind: "stopped", message: "git's time ran out" });
      if (record.path !== undefined && clone.failing?.includes(record.path) === true) {
        return err({ kind: "failed", message: `git failed on ${record.path}` });
      }
      return work(clone);
    };
    return {
      processes: () => processes,
      check: (base) =>
        call({ method: "check", dir }, (one) => {
          if (one.shallow === true) return err({ kind: "shallow", message: `${dir} is shallow` });
          return one.commits.includes(base)
            ? ok(undefined)
            : err({ kind: "missing-commit", message: `${dir} doesn't have ${base}` });
        }),
      origins: (_base, path, ranges) =>
        call({ method: "origins", dir, path }, (one) => {
          const found: { range: OldLineRange; commit: Sha }[] = [];
          for (const line of linesOf(ranges)) {
            const commit = one.lines[path]?.[line]?.[0];
            if (commit === undefined) continue;
            const last = found.at(-1);
            if (last !== undefined && last.commit === commit && last.range.last + 1 === line) {
              found[found.length - 1] = { commit, range: { first: last.range.first, last: line } };
            } else {
              found.push({ commit, range: { first: line, last: line } });
            }
          }
          return ok(found);
        }),
      changes: (_base, path, ranges, limit) =>
        call({ method: "changes", dir, path }, (one) => {
          const touched = new Set(linesOf(ranges).flatMap((line) => one.lines[path]?.[line] ?? []));
          return ok(
            one.changes
              .map((change) => change.commit)
              .filter((commit) => touched.has(commit))
              .slice(0, limit),
          );
        }),
      describe: (commits) =>
        call({ method: "describe", dir, commits }, (one) =>
          ok(one.changes.filter((change) => commits.includes(change.commit))),
        ),
    };
  }
}
