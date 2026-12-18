import type { HostKind, RepoRef } from "../../domain/review/index.ts";
import type { AnalysisEvents, ClarificationEvents, FixCheckEvents } from "../events/index.ts";
import type {
  AnalysisStore,
  CheckoutDiffs,
  Clock,
  CodeParser,
  CodeSearch,
  FeatureFlagStore,
  FileCache,
  GitHost,
  HarnessSource,
  HarnessStore,
  KnownCheckouts,
  LineHistorySources,
  LineHistoryStore,
  LocalCheckouts,
  Logger,
  ModelCatalog,
  PreferenceStore,
  PullRequestHistory,
  PullRequestStatusSource,
  RepositoryCopies,
  ReviewHistory,
  ReviewThreads,
  TicketSource,
  TranscriptStore,
} from "../ports/index.ts";

export interface AppDeps {
  /** Only the configured hosts. */
  readonly hosts: Partial<Record<HostKind, GitHost>>;
  /** The conversation on PRs' code, for the configured hosts. */
  readonly threads: Partial<Record<HostKind, ReviewThreads>>;
  /** Where PRs stand on the configured hosts: state, reviewers and CI. */
  readonly statuses: Partial<Record<HostKind, PullRequestStatusSource>>;
  /** The reviewer's last review on PRs of the configured hosts, and the PRs' diffs then. */
  readonly pullRequestHistory: Partial<Record<HostKind, PullRequestHistory>>;
  /** A PR's diff at a head its host no longer has, from a repository on this machine. */
  readonly checkoutDiffs: CheckoutDiffs;
  readonly tickets: TicketSource;
  /** The models the reviewer can choose, asked by the status and before every model run. */
  readonly models: ModelCatalog;
  readonly store: AnalysisStore;
  /** What the reviewer values: their preferences, proposals, review signals and guideline switches. */
  readonly preferences: PreferenceStore;
  /** The reviewer's past comments, for the hosts that can read them. */
  readonly history: Partial<Record<HostKind, ReviewHistory>>;
  readonly fileCache: FileCache;
  /** The feature flags the reviewer switched on this machine. */
  readonly featureFlags: FeatureFlagStore;
  /** Where a repository's harness is read from; null for one whose host can't give it. */
  readonly harnessSource: (repo: RepoRef) => HarnessSource | null;
  readonly harnessStore: HarnessStore;
  readonly parser: CodeParser;
  /** The reviewer's other repositories, for a findings pass of a run with code search on. */
  readonly codeSearch: CodeSearch;
  /** Where unchanged callers are read from, when a checkout of the PR's repository is found. */
  readonly checkouts: LocalCheckouts;
  /** The folders repositories were read from before. */
  readonly knownCheckouts: KnownCheckouts;
  /** Line history, read from a clone with the base commit's history. */
  readonly lineHistory: LineHistorySources;
  /** History's facts, and each analysis's history. */
  readonly lineHistoryStore: LineHistoryStore;
  /** megareviewer's own copies, for a repository no checkout on the machine has the commit of. */
  readonly copies: RepositoryCopies;
  /** Every model call's whole conversation, kept for Run details. */
  readonly transcripts: TranscriptStore;
  readonly events: AnalysisEvents;
  /** The answers to questions about points, as they're written. */
  readonly clarificationEvents: ClarificationEvents;
  /** Each thread's fix check as it lands. */
  readonly fixCheckEvents: FixCheckEvents;
  readonly clock: Clock;
  readonly logger: Logger;
}
