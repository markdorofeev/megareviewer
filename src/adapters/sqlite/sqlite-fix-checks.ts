import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AnalysisStore, Logger } from "../../application/ports/index.ts";
import { FixCheck } from "../../domain/review/index.ts";

const FixCheckRow = z.object({
  thread_id: z.string(),
  last_review_head: z.string(),
  state: z.string(),
  verdict: z.string().nullable(),
  reason: z.string().nullable(),
  lines: z.string(),
  error: z.string().nullable(),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  call: z.string().nullable(),
  usage: z.string().nullable(),
});

const parseJson = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

type FixCheckStore = Pick<AnalysisStore, "getFixChecks" | "saveFixCheck" | "failCheckingFixChecks">;

/** The `fix_checks` table: a row a thread and last review, which the analysis's JSON doesn't hold. */
export const createSqliteFixChecks = (db: DatabaseSync, logger: Logger): FixCheckStore => {
  const select = db.prepare(
    `SELECT thread_id, last_review_head, state, verdict, reason, lines, error, started_at, ended_at,
            call, usage
     FROM fix_checks WHERE analysis_id = ? AND last_review_head = ? ORDER BY thread_id`,
  );
  const selectAll = db.prepare(
    `SELECT thread_id, last_review_head, state, verdict, reason, lines, error, started_at, ended_at,
            call, usage
     FROM fix_checks WHERE analysis_id = ? ORDER BY last_review_head, thread_id`,
  );
  const upsert = db.prepare(
    `INSERT INTO fix_checks
       (analysis_id, last_review_head, thread_id, state, verdict, reason, lines, error, started_at,
        ended_at, call, usage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (analysis_id, last_review_head, thread_id) DO UPDATE SET
       state = excluded.state, verdict = excluded.verdict, reason = excluded.reason,
       lines = excluded.lines, error = excluded.error, started_at = excluded.started_at,
       ended_at = excluded.ended_at, call = excluded.call, usage = excluded.usage`,
  );
  const failChecking = db.prepare(
    `UPDATE fix_checks SET state = 'failed', error = ?, ended_at = ? WHERE state = 'checking'`,
  );

  return {
    async getFixChecks(id, lastReviewHead) {
      const rows =
        lastReviewHead === undefined ? selectAll.all(id) : select.all(id, lastReviewHead);
      return rows.flatMap((raw) => {
        const row = FixCheckRow.parse(raw);
        const check = FixCheck.safeParse({
          threadId: row.thread_id,
          lastReviewHead: row.last_review_head,
          state: row.state,
          verdict: row.verdict,
          reason: row.reason,
          lines: parseJson(row.lines),
          error: row.error,
          startedAt: row.started_at,
          endedAt: row.ended_at,
          call: parseJson(row.call),
          usage: parseJson(row.usage),
        });
        if (check.success) return [check.data];
        logger.warn("Ignoring a stored fix check that no longer parses", {
          analysisId: id,
          threadId: row.thread_id,
          problem: z.prettifyError(check.error),
        });
        return [];
      });
    },

    async saveFixCheck(id, check) {
      upsert.run(
        id,
        check.lastReviewHead,
        check.threadId,
        check.state,
        check.verdict,
        check.reason,
        JSON.stringify(check.lines),
        check.error,
        check.startedAt,
        check.endedAt,
        check.call === null ? null : JSON.stringify(check.call),
        check.usage === null ? null : JSON.stringify(check.usage),
      );
    },

    async failCheckingFixChecks(at, error) {
      return Number(failChecking.run(error, at).changes);
    },
  };
};
