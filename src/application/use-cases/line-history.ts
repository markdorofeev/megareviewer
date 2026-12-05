import type { FileChange, HunkId, MechanicalProof } from "../../domain/diff/index.ts";
import {
  type HunkChange,
  historyCounts,
  type InputLineHistory,
  LINE_HISTORY_BUDGET,
  type LineHistory,
  type LineHistoryGap,
  type LineHistoryRead,
  type LineOrigin,
  MAX_HUNK_CHANGES,
  mergeRanges,
  type NotGiven,
  type OldLineRange,
  type PastChange,
  selectForBudget,
  type TicketKey,
  type TicketSummary,
} from "../../domain/history/index.ts";
import type { Analysis, AnalysisId, RepoRef, Sha } from "../../domain/review/index.ts";
import { type GitError, type LineHistorySource, TICKETS_PER_REQUEST } from "../ports/index.ts";
import type { AppDeps } from "./deps.ts";
import { flagOn } from "./feature-flags.ts";
import { candidates } from "./unchanged-callers.ts";

/** Changed files whose git runs at once. */
export const HISTORY_FILES_AT_ONCE = 8;
/** git's time for one PR's history; what it read by then is kept, and the read says it was cut. */
export const HISTORY_GIT_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A summary is asked again after a week: they change rarely, and not never. */
const SUMMARY_KEPT_MS = 7 * DAY_MS;
/** A key Jira refused is asked again after a day, so a token the filter missed isn't asked on every open. */
const REFUSAL_KEPT_MS = DAY_MS;

export type HistoryDeps = Pick<
  AppDeps,
  | "lineHistory"
  | "lineHistoryStore"
  | "tickets"
  | "checkouts"
  | "knownCheckouts"
  | "copies"
  | "clock"
  | "logger"
>;

/** A hunk's old lines the PR removes or rewrites, as ranges. */
interface HunkRanges {
  readonly hunkId: HunkId;
  readonly ranges: readonly OldLineRange[];
}

/** A changed file's hunks with old lines, by the path the base commit has it at. */
interface FileRanges {
  readonly oldPath: string;
  readonly hunks: readonly HunkRanges[];
}

/** Consecutive line numbers as ranges. */
const asRanges = (lines: readonly number[]): OldLineRange[] => {
  const ranges: OldLineRange[] = [];
  for (const line of [...lines].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last !== undefined && line <= last.last + 1) {
      ranges[ranges.length - 1] = { first: last.first, last: Math.max(last.last, line) };
    } else {
      ranges.push({ first: line, last: line });
    }
  }
  return ranges;
};

/**
 * The old lines each hunk removes or rewrites, per file. Hunks that only add have none, and nor do
 * mechanical ones, which are stats only already.
 */
export const oldRanges = (
  files: readonly FileChange[],
  proofs: readonly MechanicalProof[],
): FileRanges[] => {
  const provedHunks = new Set(proofs.flatMap((proof) => proof.hunkId ?? []));
  const provedFiles = new Set(
    proofs.flatMap((proof) => (proof.hunkId === null ? [proof.path] : [])),
  );
  return files.flatMap((file): FileRanges[] => {
    if (provedFiles.has(file.path) || file.status === "added" || file.binary) return [];
    const hunks = file.hunks.flatMap((hunk): HunkRanges[] => {
      if (provedHunks.has(hunk.id)) return [];
      const removed = hunk.lines.flatMap((line) =>
        line.kind === "del" && line.oldLine !== null ? [line.oldLine] : [],
      );
      return removed.length === 0 ? [] : [{ hunkId: hunk.id, ranges: asRanges(removed) }];
    });
    return hunks.length === 0 ? [] : [{ oldPath: file.oldPath ?? file.path, hunks }];
  });
};

/** The lines of `found` within `ranges`. */
const within = (found: OldLineRange, ranges: readonly OldLineRange[]): OldLineRange[] =>
  ranges.flatMap((range) => {
    const first = Math.max(found.first, range.first);
    const last = Math.min(found.last, range.last);
    return first <= last ? [{ first, last }] : [];
  });

/** The clone to read history from, or why there's none. megareviewer's own copies never are. */
const findClone = async (
  deps: HistoryDeps,
  repo: RepoRef,
  base: Sha,
  signal: AbortSignal,
): Promise<
  | { readonly found: true; readonly dir: string; readonly source: LineHistorySource }
  | { readonly found: false; readonly gap: LineHistoryGap; readonly dir: string | null }
> => {
  const copies = deps.copies.downloadFolder;
  const tried = new Set<string>();
  let missing: string | null = null;
  let shallow: string | null = null;
  let failed: string | null = null;
  for await (const { dir, namesRepo } of candidates(deps, repo)) {
    if (tried.has(dir) || (copies !== null && dir.startsWith(copies))) continue;
    tried.add(dir);
    const source = deps.lineHistory.at(dir, signal);
    const checked = await source.check(base);
    if (checked.ok) return { found: true, dir, source };
    const { kind } = checked.error;
    if (kind === "git-missing") return { found: false, gap: "git-missing", dir };
    if (kind === "shallow") shallow ??= dir;
    else if (kind === "missing-commit" && namesRepo) missing ??= dir;
    else if (kind === "failed") failed ??= dir;
  }
  if (shallow !== null) return { found: false, gap: "shallow-clone", dir: shallow };
  if (missing !== null) return { found: false, gap: "no-base-commit", dir: missing };
  if (failed !== null) return { found: false, gap: "git-failed", dir: failed };
  return { found: false, gap: "no-clone", dir: null };
};

const elapsed = (deps: HistoryDeps, from: string): number =>
  Math.max(0, Date.parse(deps.clock.now()) - Date.parse(from));

/** Runs `work` on each item, `limit` at a time, starting none once `stop` says so. */
const pooled = async <T>(
  items: readonly T[],
  limit: number,
  stop: () => boolean,
  work: (item: T) => Promise<void>,
): Promise<number> => {
  let next = 0;
  let started = 0;
  const worker = async () => {
    for (let item = items[next]; item !== undefined && !stop(); item = items[next]) {
      next += 1;
      started += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return started;
};

/** What git read of the files: origins, each hunk's changes, and whether its time ran out. */
const readGit = async (
  deps: HistoryDeps,
  analysisId: string,
  source: LineHistorySource,
  base: Sha,
  files: readonly FileRanges[],
  stopped: () => boolean,
) => {
  const origins: LineOrigin[] = [];
  const changes: HunkChange[] = [];
  let cut = false;
  let read = 0;
  let failures = 0;
  const failedWith = (error: GitError, path: string) => {
    if (error.kind === "stopped") {
      cut = true;
      return;
    }
    failures += 1;
    deps.logger.warn("Couldn't read line history", {
      analysisId,
      step: "git",
      kind: error.kind,
      // git's words can name the file, and the log never names a path inside the repository.
      message: error.message.replaceAll(path, "a changed file"),
    });
  };
  const started = await pooled(
    files,
    HISTORY_FILES_AT_ONCE,
    () => cut || stopped(),
    async ({ oldPath, hunks }) => {
      const all = hunks.flatMap((hunk) => hunk.ranges);
      const blamed = await source.origins(base, oldPath, all);
      if (!blamed.ok) return failedWith(blamed.error, oldPath);
      for (const { range, commit } of blamed.value) {
        for (const hunk of hunks) {
          for (const lines of within(range, hunk.ranges)) {
            origins.push({ hunkId: hunk.hunkId, range: lines, commit });
          }
        }
      }
      for (const hunk of hunks) {
        const logged = await source.changes(base, oldPath, hunk.ranges, MAX_HUNK_CHANGES);
        if (!logged.ok) return failedWith(logged.error, oldPath);
        logged.value.forEach((commit, position) => {
          changes.push({ hunkId: hunk.hunkId, position, commit });
        });
      }
      read += 1;
    },
  );
  if (stopped()) cut = true;
  return { origins, changes, cut, read, left: files.length - started, failures };
};

/** The tickets of the past changes, from the store while fresh, else asked of Jira at once. */
const readTickets = async (deps: HistoryDeps, analysisId: string, keys: readonly TicketKey[]) => {
  const { site } = deps.tickets;
  const none = { jiraMs: 0, jiraRequests: 0, stale: 0 };
  if (site === null || !deps.tickets.configured || keys.length === 0) return none;
  const now = Date.parse(deps.clock.now());
  const kept = new Map(
    (await deps.lineHistoryStore.ticketSummaries(site, keys)).map((ticket) => [ticket.key, ticket]),
  );
  const fresh = (ticket: TicketSummary | undefined) =>
    ticket !== undefined &&
    now - Date.parse(ticket.fetchedAt) < (ticket.found ? SUMMARY_KEPT_MS : REFUSAL_KEPT_MS);
  const asked = [...new Set(keys)].filter((key) => !fresh(kept.get(key)));
  const stale = asked.filter((key) => kept.has(key)).length;
  if (asked.length === 0) return { ...none, stale };
  const startedAt = deps.clock.now();
  const fetched = await deps.tickets.getTicketSummaries(asked);
  const jiraMs = elapsed(deps, startedAt);
  const jiraRequests = Math.ceil(asked.length / TICKETS_PER_REQUEST);
  if (!fetched.ok) {
    deps.logger.warn("Couldn't read line history", {
      analysisId,
      step: "jira",
      kind: fetched.error.kind,
      message: fetched.error.message,
    });
    return { jiraMs, jiraRequests, stale };
  }
  await deps.lineHistoryStore.saveTicketSummaries(site, fetched.value);
  for (const ticket of fetched.value) {
    if (ticket.found) continue;
    deps.logger.warn("Jira couldn't fetch a ticket for line history", {
      analysisId,
      key: ticket.key,
      message: ticket.refusal,
    });
  }
  return { jiraMs, jiraRequests, stale };
};

/**
 * Reads why the old lines a complete analysis's PR removes or rewrites were written, from a clone
 * with the base commit's history, and keeps it beside the analysis: git per changed file, 8 at a
 * time, stopped at 30 s; past changes described once per repository; tickets asked of Jira only
 * when missing or stale. Never throws: history is best-effort, and the review is whole without it.
 */
export const readLineHistory = async (deps: HistoryDeps, analysis: Analysis): Promise<void> => {
  const analysisId = analysis.id;
  const { pullRequest } = analysis;
  if (pullRequest === null) return;
  const repo = pullRequest.ref.repo;
  const base = pullRequest.baseSha;
  let step: "git" | "jira" | "store" = "git";
  try {
    const stop = new AbortController();
    void deps.clock.wait(HISTORY_GIT_MS).then(() => stop.abort());
    const clone = await findClone(deps, repo, base, stop.signal);
    if (!clone.found) {
      step = "store";
      await deps.lineHistoryStore.save(
        analysisId,
        { state: "none", gap: clone.gap, folder: clone.dir },
        [],
        [],
      );
      deps.logger.info("Found no line history for an analysis", { analysisId, gap: clone.gap });
      return;
    }
    const { source } = clone;
    const gitStarted = deps.clock.now();
    const files = oldRanges(analysis.files, analysis.proofs);
    const git = await readGit(deps, analysisId, source, base, files, () => stop.signal.aborted);
    if (files.length > 0 && git.failures === files.length) {
      step = "store";
      await deps.lineHistoryStore.save(
        analysisId,
        { state: "none", gap: "git-failed", folder: clone.dir },
        [],
        [],
      );
      deps.logger.info("Found no line history for an analysis", { analysisId, gap: "git-failed" });
      return;
    }

    const commits = [...new Set([...git.origins, ...git.changes].map(({ commit }) => commit))];
    step = "store";
    const known = await deps.lineHistoryStore.pastChanges(repo, commits);
    const knownCommits = new Set(known.map((change) => change.commit));
    const unknown = commits.filter((commit) => !knownCommits.has(commit));
    let described: PastChange[] = [];
    let cut = git.cut;
    if (unknown.length > 0 && !stop.signal.aborted) {
      step = "git";
      const read = await source.describe(unknown);
      if (read.ok) described = read.value.map((change) => ({ ...change, repository: repo }));
      else if (read.error.kind === "stopped") cut = true;
      else {
        deps.logger.warn("Couldn't read line history", {
          analysisId,
          step: "git",
          kind: read.error.kind,
          message: read.error.message,
        });
      }
      step = "store";
      if (described.length > 0) await deps.lineHistoryStore.savePastChanges(described);
    } else if (unknown.length > 0) {
      cut = true;
    }
    const gitMs = elapsed(deps, gitStarted);
    if (cut) {
      deps.logger.warn("History was cut", {
        analysisId,
        after: "git-timeout",
        filesRead: git.read,
        filesLeft: files.length - git.read,
      });
    }

    step = "jira";
    const pastChanges = [...known, ...described];
    const jira = await readTickets(
      deps,
      analysisId,
      pastChanges.flatMap((change) => change.ticketKeys),
    );

    step = "store";
    const read: LineHistoryRead = {
      state: cut ? "cut" : "read",
      checkout: { folder: clone.dir, baseCommit: base },
      gitMs,
      gitProcesses: source.processes(),
      jiraMs: jira.jiraMs,
      jiraRequests: jira.jiraRequests,
    };
    await deps.lineHistoryStore.save(analysisId, read, mergeRanges(git.origins), git.changes);
    const history = await deps.lineHistoryStore.load(analysisId, deps.tickets.site);
    const counts = history === null ? null : historyCounts(history);
    deps.logger.info("Read the line history of an analysis", {
      analysisId,
      state: read.state,
      hunks: counts?.hunks ?? 0,
      pastChanges: counts?.pastChanges ?? 0,
      pastChangesKnown: known.length,
      tickets: counts?.tickets ?? 0,
      ticketsFromJira: counts?.ticketsFromJira ?? 0,
      ticketsStale: jira.stale,
      fixes: counts?.fixes ?? 0,
      gitMs: read.gitMs,
      gitProcesses: read.gitProcesses,
      jiraMs: read.jiraMs,
      jiraRequests: read.jiraRequests,
    });
  } catch (error) {
    deps.logger.warn("Couldn't read line history", {
      analysisId,
      step,
      kind: "internal",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

/** What a run is given of its analysis's line history, and the history its citations are checked on. */
export interface RunHistory {
  /** Null with the flag off when the run started. */
  readonly input: InputLineHistory | null;
  /** The history the block was cut from; null when none was given. */
  readonly history: LineHistory | null;
  /** For the run's warnings: why a history it read wasn't given. */
  readonly warnings: readonly string[];
}

export const NO_RUN_HISTORY: RunHistory = { input: null, history: null, warnings: [] };

const OVER_BUDGET = `Line history was left out: even cut, it was over the ${LINE_HISTORY_BUDGET / 1024} KB it may take`;

/**
 * The analysis's line history as a run is given it, when the flag is on: whatever is in when the
 * run starts, which never waits for it, cut to its budget, hunks with fixes kept longest.
 */
export const historyForRun = async (
  deps: Pick<AppDeps, "featureFlags" | "lineHistoryStore" | "tickets">,
  analysisId: AnalysisId,
  files: readonly FileChange[],
): Promise<RunHistory> => {
  if (!(await flagOn(deps, "line-history"))) return NO_RUN_HISTORY;
  const notGiven = (why: NotGiven, warnings: readonly string[] = []): RunHistory => ({
    input: { given: false, why },
    history: null,
    warnings,
  });
  const history = await deps.lineHistoryStore.load(analysisId, deps.tickets.site);
  if (history === null) return notGiven("not-in");
  if (history.read.state === "none") return notGiven("no-history");
  const hunks = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .flatMap((file) => file.hunks.map((hunk) => ({ id: hunk.id, path: file.path })));
  const selected = selectForBudget(history, hunks, LINE_HISTORY_BUDGET);
  if (selected === null) return notGiven("empty");
  if ("over" in selected) return notGiven("over-budget", [OVER_BUDGET]);
  return {
    input: { given: true, block: selected.block, bytes: selected.bytes },
    history,
    warnings: [],
  };
};

/** Says what a run was given of line history, when the flag was on. */
export const logRunHistory = (
  logger: AppDeps["logger"],
  analysisId: AnalysisId,
  run: string,
  given: InputLineHistory | null,
): void => {
  if (given === null) return;
  logger.info(
    "Gave a run its line history",
    given.given
      ? {
          analysisId,
          run,
          bytes: given.bytes,
          pastChanges: given.block.pastChanges.length,
          rangesCut: given.block.rangesCut,
          pastChangesCut: given.block.pastChangesCut,
        }
      : { analysisId, run, notGiven: given.why },
  );
};
