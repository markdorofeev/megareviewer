import type {
  HunkChange,
  LineHistory,
  LineHistoryRead,
  LineOrigin,
  PastChange,
  TicketKey,
  TicketSummary,
} from "../../domain/history/index.ts";
import type { AnalysisId, RepoRef, Sha } from "../../domain/review/index.ts";
import type { LineHistoryStore } from "../ports/index.ts";

const changeKey = ({ host, owner, repo }: RepoRef, commit: string) =>
  `${host}/${owner}/${repo}/${commit}`;

/** History in memory. An analysis's past changes are found by commit alone, in any repository. */
export class InMemoryLineHistoryStore implements LineHistoryStore {
  private readonly changes = new Map<string, PastChange>();
  private readonly tickets = new Map<string, TicketSummary>();
  private readonly analyses = new Map<
    AnalysisId,
    {
      readonly read: LineHistoryRead;
      readonly origins: readonly LineOrigin[];
      readonly changes: readonly HunkChange[];
    }
  >();
  /** Every save, in order. */
  readonly saves: AnalysisId[] = [];

  async pastChanges(repository: RepoRef, commits: readonly Sha[]): Promise<PastChange[]> {
    return [...new Set(commits)].flatMap(
      (commit) => this.changes.get(changeKey(repository, commit)) ?? [],
    );
  }

  async savePastChanges(changes: readonly PastChange[]): Promise<void> {
    for (const change of changes)
      this.changes.set(changeKey(change.repository, change.commit), change);
  }

  async ticketSummaries(site: string, keys: readonly TicketKey[]): Promise<TicketSummary[]> {
    return [...new Set(keys)].flatMap((key) => this.tickets.get(`${site} ${key}`) ?? []);
  }

  async saveTicketSummaries(site: string, tickets: readonly TicketSummary[]): Promise<void> {
    for (const ticket of tickets) this.tickets.set(`${site} ${ticket.key}`, ticket);
  }

  async load(analysisId: AnalysisId, site: string | null): Promise<LineHistory | null> {
    const saved = this.analyses.get(analysisId);
    if (saved === undefined) return null;
    const commits = new Set([
      ...saved.origins.map((origin) => origin.commit),
      ...saved.changes.map((change) => change.commit),
    ]);
    const pastChanges = [...this.changes.values()].filter((change) => commits.has(change.commit));
    const keys = pastChanges.flatMap((change) => change.ticketKeys);
    const tickets = site === null ? [] : await this.ticketSummaries(site, keys);
    return {
      ...saved,
      pastChanges: new Map(pastChanges.map((change) => [change.commit, change])),
      tickets: new Map(tickets.map((ticket) => [ticket.key, ticket])),
    };
  }

  async save(
    analysisId: AnalysisId,
    read: LineHistoryRead,
    origins: readonly LineOrigin[],
    changes: readonly HunkChange[],
  ): Promise<void> {
    this.saves.push(analysisId);
    this.analyses.set(analysisId, { read, origins: [...origins], changes: [...changes] });
  }
}
