import type { AnalysisId, FixCheck } from "../../domain/review/index.ts";

export type FixCheckEvent =
  /** A thread's check as it's stored: started, done or failed. */
  | { readonly type: "check"; readonly check: FixCheck }
  /** No check of the analysis is running any more. */
  | { readonly type: "idle" };

export type FixCheckEventListener = (event: FixCheckEvent) => void;

/**
 * In-process pub/sub of an analysis's fix checks as each lands. Its own, not the analysis's events:
 * those follow a run and end at its `done`, and a check comes long after.
 */
export interface FixCheckEvents {
  emit(id: AnalysisId, event: FixCheckEvent): void;
  /** Returns the unsubscribe function. */
  subscribe(id: AnalysisId, listener: FixCheckEventListener): () => void;
}

export const createFixCheckEvents = (): FixCheckEvents => {
  const listeners = new Map<AnalysisId, Set<FixCheckEventListener>>();
  return {
    emit(id, event) {
      // A copy, so a listener can unsubscribe while being called.
      for (const listener of [...(listeners.get(id) ?? [])]) listener(event);
    },
    subscribe(id, listener) {
      const forId = listeners.get(id) ?? new Set();
      // Wrapped, so subscribing the same function twice gives two independent subscriptions.
      const subscription: FixCheckEventListener = (event) => listener(event);
      forId.add(subscription);
      listeners.set(id, forId);
      return () => {
        forId.delete(subscription);
        if (forId.size === 0 && listeners.get(id) === forId) listeners.delete(id);
      };
    },
  };
};
