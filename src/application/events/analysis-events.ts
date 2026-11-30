import type {
  AnalysisId,
  StageName,
  StageStatus,
  WrittenFinding,
} from "../../domain/review/index.ts";

export type AnalysisEvent =
  | { readonly type: "updated"; readonly stage: StageName; readonly status: StageStatus }
  /**
   * The findings the findings pass has written so far, as the model wrote them, before any check:
   * sent when the list grows, and empty when a retry starts it again. Never stored.
   */
  | { readonly type: "progress"; readonly findings: readonly WrittenFinding[] }
  | { readonly type: "done" };

export type AnalysisEventListener = (event: AnalysisEvent) => void;

/**
 * In-process pub/sub of analysis progress. No buffering: clients refetch the view on connect, but
 * for the findings written so far, which aren't in the view, so the latest list is kept.
 */
export interface AnalysisEvents {
  emit(id: AnalysisId, event: AnalysisEvent): void;
  /** Returns the unsubscribe function. */
  subscribe(id: AnalysisId, listener: AnalysisEventListener): () => void;
  /** The last list of findings written while the findings pass runs; null otherwise. */
  latestProgress(id: AnalysisId): readonly WrittenFinding[] | null;
}

export const createAnalysisEvents = (): AnalysisEvents => {
  const listeners = new Map<AnalysisId, Set<AnalysisEventListener>>();
  const progress = new Map<AnalysisId, readonly WrittenFinding[]>();
  return {
    emit(id, event) {
      if (event.type === "progress") progress.set(id, event.findings);
      else if (
        event.type === "done" ||
        (event.stage === "findings" && event.status !== "running")
      ) {
        progress.delete(id);
      }
      // A copy, so a listener can unsubscribe while being called.
      for (const listener of [...(listeners.get(id) ?? [])]) listener(event);
    },
    subscribe(id, listener) {
      const forId = listeners.get(id) ?? new Set();
      // Wrapped, so subscribing the same function twice gives two independent subscriptions.
      const subscription: AnalysisEventListener = (event) => listener(event);
      forId.add(subscription);
      listeners.set(id, forId);
      return () => {
        forId.delete(subscription);
        if (forId.size === 0 && listeners.get(id) === forId) listeners.delete(id);
      };
    },
    latestProgress: (id) => progress.get(id) ?? null,
  };
};
