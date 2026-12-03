import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AnalysisStore, Logger } from "../../application/ports/index.ts";
import { Clarification } from "../../domain/review/index.ts";

const ClarificationRow = z.object({
  id: z.string(),
  point_id: z.string(),
  position: z.number(),
  question: z.string(),
  answer: z.string().nullable(),
  state: z.string(),
  error: z.string().nullable(),
  asked_at: z.string(),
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

type ClarificationStore = Pick<
  AnalysisStore,
  "getClarifications" | "saveClarification" | "clearClarifications" | "failAnsweringClarifications"
>;

/** The `clarifications` table: a row a question, which the analysis's JSON doesn't hold. */
export const createSqliteClarifications = (
  db: DatabaseSync,
  logger: Logger,
): ClarificationStore => {
  const select = db.prepare(
    `SELECT id, point_id, position, question, answer, state, error, asked_at, ended_at, call, usage
     FROM clarifications WHERE analysis_id = ? ORDER BY point_id, position`,
  );
  const upsert = db.prepare(
    `INSERT INTO clarifications
       (id, analysis_id, point_id, position, question, answer, state, error, asked_at, ended_at,
        call, usage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       answer = excluded.answer, state = excluded.state, error = excluded.error,
       ended_at = excluded.ended_at, call = excluded.call, usage = excluded.usage`,
  );
  const deleteAll = db.prepare("DELETE FROM clarifications WHERE analysis_id = ?");
  const failAnswering = db.prepare(
    `UPDATE clarifications SET state = 'failed', error = ?, ended_at = ?
     WHERE state = 'answering'`,
  );

  return {
    async getClarifications(id) {
      return select.all(id).flatMap((raw) => {
        const row = ClarificationRow.parse(raw);
        const clarification = Clarification.safeParse({
          id: row.id,
          pointId: row.point_id,
          order: row.position,
          question: row.question,
          answer: row.answer,
          state: row.state,
          error: row.error,
          askedAt: row.asked_at,
          endedAt: row.ended_at,
          call: parseJson(row.call),
          usage: parseJson(row.usage),
        });
        if (clarification.success) return [clarification.data];
        logger.warn("Ignoring a stored clarification that no longer parses", {
          analysisId: id,
          clarificationId: row.id,
          problem: z.prettifyError(clarification.error),
        });
        return [];
      });
    },

    async saveClarification(id, clarification) {
      upsert.run(
        clarification.id,
        id,
        clarification.pointId,
        clarification.order,
        clarification.question,
        clarification.answer,
        clarification.state,
        clarification.error,
        clarification.askedAt,
        clarification.endedAt,
        clarification.call === null ? null : JSON.stringify(clarification.call),
        clarification.usage === null ? null : JSON.stringify(clarification.usage),
      );
    },

    async clearClarifications(id) {
      deleteAll.run(id);
    },

    async failAnsweringClarifications(at, error) {
      return Number(failAnswering.run(error, at).changes);
    },
  };
};
