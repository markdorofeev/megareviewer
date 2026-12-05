import type {
  DescribedChange,
  GitError,
  LineHistorySource,
  LineHistorySources,
} from "../../application/ports/index.ts";
import {
  MAX_TICKETS_PER_CHANGE,
  type OldLineRange,
  pullRequestFromSubject,
  TicketKey,
} from "../../domain/history/index.ts";
import { extractTicketKeys, type Sha } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import { type GitOutput, type RunGit, runGit } from "./run-git.ts";

const FULL_SHA = /^[0-9a-f]{40}$/;
const IGNORE_REVS = ".git-blame-ignore-revs";

const decoder = new TextDecoder("utf-8");
const text = (output: GitOutput): string => decoder.decode(output.stdout);

const ranges = (spans: readonly OldLineRange[]): string[] =>
  spans.flatMap(({ first, last }) => ["-L", `${first},${last}`]);

/**
 * `blame --porcelain`'s lines by the commit that wrote each: a header "<sha> <old> <final>[ <n>]"
 * starts every line's entry. Lines of one commit next to each other become one range.
 */
export const parseBlame = (out: string): { range: OldLineRange; commit: Sha }[] => {
  const byLine = new Map<number, Sha>();
  for (const line of out.split("\n")) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)(?: \d+)?$/.exec(line);
    if (header?.[1] !== undefined && header[2] !== undefined) {
      byLine.set(Number(header[2]), header[1]);
    }
  }
  const lines = [...byLine.keys()].sort((a, b) => a - b);
  const found: { range: OldLineRange; commit: Sha }[] = [];
  for (const line of lines) {
    const commit = byLine.get(line);
    if (commit === undefined) continue;
    const last = found.at(-1);
    if (last !== undefined && last.commit === commit && last.range.last + 1 === line) {
      found[found.length - 1] = { commit, range: { first: last.range.first, last: line } };
    } else {
      found.push({ commit, range: { first: line, last: line } });
    }
  }
  return found;
};

/** The commits a repository's `.git-blame-ignore-revs` names, comments and blank lines left out. */
export const parseIgnoreRevs = (out: string): Sha[] =>
  out.split("\n").flatMap((line) => {
    const sha = line.replace(/#.*$/, "").trim();
    return FULL_SHA.test(sha) ? [sha] : [];
  });

/** The ticket keys of a past change's subjects, as many as it keeps. */
const ticketKeysOf = (subjects: readonly string[]): TicketKey[] =>
  extractTicketKeys(subjects)
    .flatMap((key) => {
      const parsed = TicketKey.safeParse(key);
      return parsed.success ? [parsed.data] : [];
    })
    .slice(0, MAX_TICKETS_PER_CHANGE);

/**
 * A clone read for history with the `git` command, at the base commit and along its first
 * parents, so each line's commit is the one the base branch took it in. Nothing it runs writes.
 */
export const createGitLineHistory = (
  options: { readonly run?: RunGit } = {},
): LineHistorySources => ({
  at(dir: string, signal: AbortSignal): LineHistorySource {
    const run = options.run ?? runGit;
    let processes = 0;
    const ignored = new Map<Sha, Promise<Sha[]>>();

    const git = async (args: readonly string[], input?: string): Promise<GitOutput> => {
      processes += 1;
      return run(dir, args, input, signal);
    };

    const failure = (output: GitOutput, what: string): GitError =>
      signal.aborted
        ? { kind: "stopped", message: "git's time for line history ran out" }
        : output.code === null
          ? { kind: "git-missing", message: output.stderr }
          : { kind: "failed", message: `git ${what} failed: ${output.stderr}` };

    /** The commits blame skips: those the base commit's `.git-blame-ignore-revs` names. */
    const ignoredAt = (base: Sha): Promise<Sha[]> => {
      const known = ignored.get(base);
      if (known !== undefined) return known;
      const reading = git(["cat-file", "-p", `${base}:${IGNORE_REVS}`]).then((output) =>
        output.code === 0 ? parseIgnoreRevs(text(output)) : [],
      );
      ignored.set(base, reading);
      return reading;
    };

    return {
      processes: () => processes,

      async check(base) {
        if (!FULL_SHA.test(base)) return err({ kind: "failed", message: `Not a commit: ${base}` });
        const shallow = await git(["rev-parse", "--is-shallow-repository"]);
        if (shallow.code !== 0) return err(failure(shallow, "rev-parse"));
        if (text(shallow).trim() === "true") {
          return err({ kind: "shallow", message: `${dir} is a shallow clone` });
        }
        const has = await git(["cat-file", "-e", `${base}^{commit}`]);
        if (has.code === null) return err(failure(has, "cat-file"));
        if (has.code !== 0) {
          return err({ kind: "missing-commit", message: `${dir} doesn't have commit ${base}` });
        }
        return ok(undefined);
      },

      async origins(base, path, spans) {
        if (spans.length === 0) return ok([]);
        // The revisions come from the base commit's file, not the working tree, which may differ.
        const skipped = (await ignoredAt(base)).flatMap((sha) => ["--ignore-rev", sha]);
        const output = await git([
          "blame",
          "--first-parent",
          "-w",
          "--porcelain",
          ...skipped,
          ...ranges(spans),
          base,
          "--",
          path,
        ]);
        return output.code === 0 ? ok(parseBlame(text(output))) : err(failure(output, "blame"));
      },

      async changes(base, path, spans, limit) {
        if (spans.length === 0) return ok([]);
        const output = await git([
          "log",
          "--first-parent",
          "-s",
          "--format=%H",
          "-n",
          String(limit),
          ...spans.flatMap(({ first, last }) => ["-L", `${first},${last}:${path}`]),
          base,
          "--",
        ]);
        if (output.code !== 0) return err(failure(output, "log -L"));
        return ok(
          text(output)
            .split("\n")
            .filter((line) => FULL_SHA.test(line)),
        );
      },

      async describe(commits): Promise<Result<DescribedChange[], GitError>> {
        const wanted = commits.filter((sha) => FULL_SHA.test(sha));
        if (wanted.length === 0) return ok([]);
        const output = await git(
          ["log", "--no-walk=unsorted", "--stdin", "--format=%H%x00%ct%x00%P%x00%s"],
          wanted.map((sha) => `${sha}\n`).join(""),
        );
        if (output.code !== 0) return err(failure(output, "log"));
        const described: DescribedChange[] = [];
        for (const line of text(output).split("\n")) {
          const [commit, time, parents, subject] = line.split("\0");
          if (commit === undefined || !FULL_SHA.test(commit) || subject === undefined) continue;
          const [first, second] = (parents ?? "").split(" ");
          let branch: string[] = [];
          if (first !== undefined && second !== undefined && second !== "") {
            const merged = await git([
              "log",
              "--no-merges",
              "--reverse",
              "--format=%s",
              `${first}..${second}`,
            ]);
            if (merged.code !== 0) return err(failure(merged, "log"));
            branch = text(merged)
              .split("\n")
              .filter((one) => one !== "");
          }
          described.push({
            commit,
            mergedAt: new Date(Number(time) * 1000).toISOString(),
            pullRequest: pullRequestFromSubject(subject),
            subject: branch[0] ?? subject,
            ticketKeys: ticketKeysOf([subject, ...branch]),
          });
        }
        return ok(described);
      },
    };
  },
});
