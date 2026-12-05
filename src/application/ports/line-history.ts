import type {
  HunkChange,
  LineHistory,
  LineHistoryRead,
  LineOrigin,
  OldLineRange,
  PastChange,
  TicketKey,
  TicketSummary,
} from "../../domain/history/index.ts";
import type { AnalysisId, RepoRef, Sha } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";

/**
 * Why git couldn't read history. missing-commit: the clone doesn't have the base commit. shallow:
 * it's a shallow clone. git-missing: git couldn't be started. stopped: its time ran out.
 */
export interface GitError {
  readonly kind: "missing-commit" | "shallow" | "git-missing" | "failed" | "stopped";
  readonly message: string;
}

/** A past change as git describes it; the repository is the caller's. */
export type DescribedChange = Omit<PastChange, "repository">;

/** A clone's history at the base commit, read with git and never written. */
export interface LineHistorySource {
  /** Whether the clone has the base commit and its history: not shallow. */
  check(base: Sha): Promise<Result<void, GitError>>;
  /** The commit on the base branch that last wrote each line of the ranges, as ranges. */
  origins(
    base: Sha,
    path: string,
    ranges: readonly OldLineRange[],
  ): Promise<Result<{ readonly range: OldLineRange; readonly commit: Sha }[], GitError>>;
  /** The last `limit` changes the base branch took to the ranges, newest first. */
  changes(
    base: Sha,
    path: string,
    ranges: readonly OldLineRange[],
    limit: number,
  ): Promise<Result<Sha[], GitError>>;
  describe(commits: readonly Sha[]): Promise<Result<DescribedChange[], GitError>>;
  /** How many git processes it has started. */
  processes(): number;
}

/** Opens the clone in a folder for history; its git stops when `signal` aborts. */
export interface LineHistorySources {
  at(dir: string, signal: AbortSignal): LineHistorySource;
}

/** History's facts: past changes and tickets shared by every analysis, the rest an analysis's own. */
export interface LineHistoryStore {
  /** The ones already known. */
  pastChanges(repository: RepoRef, commits: readonly Sha[]): Promise<PastChange[]>;
  savePastChanges(changes: readonly PastChange[]): Promise<void>;
  ticketSummaries(site: string, keys: readonly TicketKey[]): Promise<TicketSummary[]>;
  saveTicketSummaries(site: string, tickets: readonly TicketSummary[]): Promise<void>;
  /** The analysis's history with the tickets of `site`, or none; null before it was read. */
  load(analysisId: AnalysisId, site: string | null): Promise<LineHistory | null>;
  /** Replaces what the analysis had. */
  save(
    analysisId: AnalysisId,
    read: LineHistoryRead,
    origins: readonly LineOrigin[],
    changes: readonly HunkChange[],
  ): Promise<void>;
}
