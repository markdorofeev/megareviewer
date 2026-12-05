import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Clock, LineHistoryStore, Logger } from "../../application/ports/index.ts";
import {
  HunkChange,
  type LineHistory,
  LineHistoryRead,
  LineOrigin,
  PastChange,
  type TicketKey,
  TicketSummary,
} from "../../domain/history/index.ts";
import type { RepoRef, Sha } from "../../domain/review/index.ts";

const PastChangeRow = z.object({
  host: z.string(),
  owner: z.string(),
  repo: z.string(),
  sha: z.string(),
  merged_at: z.string(),
  pull_request: z.number().nullable(),
  subject: z.string(),
});
const TicketRow = z.object({ sha: z.string(), ticket_key: z.string() });
const SummaryRow = z.object({
  key: z.string(),
  summary: z.string().nullable(),
  type: z.string().nullable(),
  refusal: z.string().nullable(),
  fetched_at: z.string(),
});
const ReadRow = z.object({
  state: z.string(),
  gap: z.string().nullable(),
  folder: z.string().nullable(),
  base_sha: z.string().nullable(),
  git_ms: z.number().nullable(),
  git_processes: z.number().nullable(),
  jira_ms: z.number().nullable(),
  jira_requests: z.number().nullable(),
});
const OriginRow = z.object({
  hunk_id: z.string(),
  first_line: z.number(),
  last_line: z.number(),
  sha: z.string(),
});
const ChangeRow = z.object({ hunk_id: z.string(), position: z.number(), sha: z.string() });

/** SQLite's limit on a statement's parameters is 32,766; this leaves room for the others. */
const CHUNK = 500;

const chunks = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, at) =>
    items.slice(at * CHUNK, (at + 1) * CHUNK),
  );

const marks = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

/**
 * A LineHistoryStore on the analyses' database. A row that no longer parses is logged and left out:
 * history is evidence the run may go without, never a reason to fail it.
 */
export const createSqliteLineHistoryStore = (
  db: DatabaseSync,
  { clock, logger }: { readonly clock: Clock; readonly logger: Logger },
): LineHistoryStore => {
  const transaction = (work: () => void): void => {
    db.exec("BEGIN IMMEDIATE");
    try {
      work();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  const upsertChange = db.prepare(
    `INSERT INTO past_changes (host, owner, repo, sha, merged_at, pull_request, subject)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (host, owner, repo, sha) DO UPDATE SET
       merged_at = excluded.merged_at, pull_request = excluded.pull_request, subject = excluded.subject`,
  );
  const deleteTickets = db.prepare(
    "DELETE FROM past_change_tickets WHERE host = ? AND owner = ? AND repo = ? AND sha = ?",
  );
  const insertTicket = db.prepare(
    `INSERT INTO past_change_tickets (host, owner, repo, sha, position, ticket_key)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const upsertSummary = db.prepare(
    `INSERT INTO ticket_summaries (site, key, summary, type, refusal, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (site, key) DO UPDATE SET summary = excluded.summary, type = excluded.type,
       refusal = excluded.refusal, fetched_at = excluded.fetched_at`,
  );
  const selectRead = db.prepare(
    `SELECT state, gap, folder, base_sha, git_ms, git_processes, jira_ms, jira_requests
     FROM line_history_reads WHERE analysis_id = ?`,
  );
  const selectOrigins = db.prepare(
    `SELECT hunk_id, first_line, last_line, sha FROM line_origins WHERE analysis_id = ?
     ORDER BY hunk_id, first_line`,
  );
  const selectChanges = db.prepare(
    `SELECT hunk_id, position, sha FROM hunk_changes WHERE analysis_id = ?
     ORDER BY hunk_id, position`,
  );
  const selectAnalysisChanges = db.prepare(
    `SELECT p.host, p.owner, p.repo, p.sha, p.merged_at, p.pull_request, p.subject
     FROM analyses a JOIN past_changes p
       ON p.host = a.host AND p.owner = a.owner AND p.repo = a.repo
     WHERE a.id = ? AND p.sha IN (
       SELECT sha FROM line_origins WHERE analysis_id = a.id
       UNION SELECT sha FROM hunk_changes WHERE analysis_id = a.id)`,
  );
  const selectAnalysisTickets = db.prepare(
    `SELECT t.sha, t.ticket_key FROM analyses a JOIN past_change_tickets t
       ON t.host = a.host AND t.owner = a.owner AND t.repo = a.repo
     WHERE a.id = ? AND t.sha IN (
       SELECT sha FROM line_origins WHERE analysis_id = a.id
       UNION SELECT sha FROM hunk_changes WHERE analysis_id = a.id)
     ORDER BY t.sha, t.position`,
  );
  const deleteRead = db.prepare("DELETE FROM line_history_reads WHERE analysis_id = ?");
  const deleteOrigins = db.prepare("DELETE FROM line_origins WHERE analysis_id = ?");
  const deleteChanges = db.prepare("DELETE FROM hunk_changes WHERE analysis_id = ?");
  const insertRead = db.prepare(
    `INSERT INTO line_history_reads (analysis_id, state, gap, folder, base_sha, git_ms,
       git_processes, jira_ms, jira_requests, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertOrigin = db.prepare(
    `INSERT INTO line_origins (analysis_id, hunk_id, first_line, last_line, sha)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const insertChange = db.prepare(
    "INSERT INTO hunk_changes (analysis_id, hunk_id, position, sha) VALUES (?, ?, ?, ?)",
  );

  /** Past changes with their tickets, from rows; one that doesn't parse is logged and left out. */
  const toPastChanges = (rows: readonly unknown[], tickets: readonly unknown[]): PastChange[] => {
    const keys = new Map<string, string[]>();
    for (const row of tickets) {
      const { sha, ticket_key } = TicketRow.parse(row);
      keys.set(sha, [...(keys.get(sha) ?? []), ticket_key]);
    }
    return rows.flatMap((row) => {
      const { host, owner, repo, sha, merged_at, pull_request, subject } = PastChangeRow.parse(row);
      const parsed = PastChange.safeParse({
        repository: { host, owner, repo },
        commit: sha,
        mergedAt: merged_at,
        pullRequest: pull_request,
        subject,
        ticketKeys: keys.get(sha) ?? [],
      });
      if (!parsed.success) {
        logger.warn("Ignoring a stored past change that no longer parses", { commit: sha });
        return [];
      }
      return [parsed.data];
    });
  };

  const toSummary = (row: unknown): TicketSummary | null => {
    const { key, summary, type, refusal, fetched_at } = SummaryRow.parse(row);
    const parsed = TicketSummary.safeParse(
      summary !== null && type !== null
        ? { found: true, key, summary, type, fetchedAt: fetched_at }
        : { found: false, key, refusal: refusal ?? "", fetchedAt: fetched_at },
    );
    return parsed.success ? parsed.data : null;
  };

  const ticketSummaries = (site: string, keys: readonly TicketKey[]): TicketSummary[] =>
    chunks([...new Set(keys)]).flatMap((part) =>
      db
        .prepare(
          `SELECT key, summary, type, refusal, fetched_at FROM ticket_summaries
           WHERE site = ? AND key IN (${marks(part.length)})`,
        )
        .all(site, ...part)
        .flatMap((row) => toSummary(row) ?? []),
    );

  return {
    async pastChanges({ host, owner, repo }: RepoRef, commits: readonly Sha[]) {
      return chunks([...new Set(commits)]).flatMap((part) => {
        const where = `host = ? AND owner = ? AND repo = ? AND sha IN (${marks(part.length)})`;
        const rows = db
          .prepare(
            `SELECT host, owner, repo, sha, merged_at, pull_request, subject FROM past_changes
             WHERE ${where}`,
          )
          .all(host, owner, repo, ...part);
        const tickets = db
          .prepare(
            `SELECT sha, ticket_key FROM past_change_tickets WHERE ${where} ORDER BY sha, position`,
          )
          .all(host, owner, repo, ...part);
        return toPastChanges(rows, tickets);
      });
    },

    async savePastChanges(changes) {
      transaction(() => {
        for (const change of changes) {
          const { host, owner, repo } = change.repository;
          upsertChange.run(
            host,
            owner,
            repo,
            change.commit,
            change.mergedAt,
            change.pullRequest,
            change.subject,
          );
          deleteTickets.run(host, owner, repo, change.commit);
          change.ticketKeys.forEach((key, position) => {
            insertTicket.run(host, owner, repo, change.commit, position, key);
          });
        }
      });
    },

    async ticketSummaries(site, keys) {
      return ticketSummaries(site, keys);
    },

    async saveTicketSummaries(site, tickets) {
      transaction(() => {
        for (const ticket of tickets) {
          upsertSummary.run(
            site,
            ticket.key,
            ticket.found ? ticket.summary : null,
            ticket.found ? ticket.type : null,
            ticket.found ? null : ticket.refusal,
            ticket.fetchedAt,
          );
        }
      });
    },

    async load(analysisId, site): Promise<LineHistory | null> {
      const row = selectRead.get(analysisId);
      if (row === undefined) return null;
      const stored = ReadRow.parse(row);
      const read = LineHistoryRead.safeParse(
        stored.state === "none"
          ? { state: "none", gap: stored.gap, folder: stored.folder }
          : {
              state: stored.state,
              checkout: { folder: stored.folder, baseCommit: stored.base_sha },
              gitMs: stored.git_ms,
              gitProcesses: stored.git_processes,
              jiraMs: stored.jira_ms,
              jiraRequests: stored.jira_requests,
            },
      );
      if (!read.success) {
        logger.warn("Ignoring stored line history that no longer parses", { analysisId });
        return null;
      }
      const origins = selectOrigins.all(analysisId).flatMap((one) => {
        const { hunk_id, first_line, last_line, sha } = OriginRow.parse(one);
        const parsed = LineOrigin.safeParse({
          hunkId: hunk_id,
          range: { first: first_line, last: last_line },
          commit: sha,
        });
        return parsed.success ? [parsed.data] : [];
      });
      const changes = selectChanges.all(analysisId).flatMap((one) => {
        const { hunk_id, position, sha } = ChangeRow.parse(one);
        const parsed = HunkChange.safeParse({ hunkId: hunk_id, position, commit: sha });
        return parsed.success ? [parsed.data] : [];
      });
      const pastChanges = toPastChanges(
        selectAnalysisChanges.all(analysisId),
        selectAnalysisTickets.all(analysisId),
      );
      const keys = pastChanges.flatMap((change) => change.ticketKeys);
      const tickets = site === null ? [] : ticketSummaries(site, keys);
      return {
        read: read.data,
        origins,
        changes,
        pastChanges: new Map(pastChanges.map((change) => [change.commit, change])),
        tickets: new Map(tickets.map((ticket) => [ticket.key, ticket])),
      };
    },

    async save(analysisId, read, origins, changes) {
      transaction(() => {
        deleteRead.run(analysisId);
        deleteOrigins.run(analysisId);
        deleteChanges.run(analysisId);
        if (read.state === "none") {
          insertRead.run(
            analysisId,
            "none",
            read.gap,
            read.folder,
            null,
            null,
            null,
            null,
            null,
            clock.now(),
          );
        } else {
          insertRead.run(
            analysisId,
            read.state,
            null,
            read.checkout.folder,
            read.checkout.baseCommit,
            Math.round(read.gitMs),
            read.gitProcesses,
            Math.round(read.jiraMs),
            read.jiraRequests,
            clock.now(),
          );
        }
        for (const { hunkId, range, commit } of origins) {
          insertOrigin.run(analysisId, hunkId, range.first, range.last, commit);
        }
        for (const { hunkId, position, commit } of changes) {
          insertChange.run(analysisId, hunkId, position, commit);
        }
      });
    },
  };
};
