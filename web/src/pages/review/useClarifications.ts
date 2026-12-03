import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AnalysisId,
  Clarification,
  ClarificationId,
  PointId,
} from "../../../../src/domain/review/index.ts";
import { errorMessage, useApi } from "../../api/index.ts";

/** A clarification as the card shows it: while it's answering, the answer as far as it's written. */
export interface ShownClarification extends Clarification {
  readonly written: string | null;
}

const NONE: readonly ShownClarification[] = [];

/**
 * The questions about the run's points, from the view, each answering one followed as its answer
 * is written: a page opened or reloaded mid-answer follows it too. An answer's end, and a question
 * asked, read the view again.
 */
export const useClarifications = (
  analysisId: AnalysisId,
  stored: readonly Clarification[],
  refetch: () => Promise<void>,
) => {
  const { client, followClarification } = useApi();
  const [texts, setTexts] = useState<ReadonlyMap<ClarificationId, string>>(new Map());
  // An answer's end, which can come before the view that has it.
  const [ended, setEnded] = useState<ReadonlyMap<ClarificationId, Clarification>>(new Map());
  const all = useMemo(() => stored.map((one) => ended.get(one.id) ?? one), [stored, ended]);
  const answering = all.flatMap((one) => (one.state === "answering" ? [one.id] : []));
  const following = answering.join(" ");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `following` names the answering ones.
  useEffect(() => {
    const stops = answering.map((id) =>
      followClarification(analysisId, id, (event) => {
        if (event.type === "text") {
          setTexts((previous) => new Map(previous).set(id, event.text));
          return;
        }
        if (event.type === "ended") {
          setEnded((previous) => new Map(previous).set(id, event.clarification));
        }
        void refetch();
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [analysisId, followClarification, following, refetch]);

  const byPoint = useMemo(() => {
    const grouped = new Map<PointId, ShownClarification[]>();
    for (const one of [...all].sort((a, b) => a.order - b.order)) {
      const shown = {
        ...one,
        written: one.state === "answering" ? (texts.get(one.id) ?? "") : null,
      };
      grouped.set(one.pointId, [...(grouped.get(one.pointId) ?? []), shown]);
    }
    return grouped;
  }, [all, texts]);

  /** Asks about a point; answers why it couldn't, or null. */
  const ask = useCallback(
    async (pointId: PointId, question: string): Promise<string | null> => {
      const asked = await client.askAboutPoint(analysisId, pointId, { question });
      if (!asked.ok) return errorMessage(asked.error);
      await refetch();
      return null;
    },
    [analysisId, client, refetch],
  );

  const of = useCallback((pointId: PointId) => byPoint.get(pointId) ?? NONE, [byPoint]);
  return { of, ask };
};
