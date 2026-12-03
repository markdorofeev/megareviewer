import type { Clarification, ClarificationId } from "../../domain/review/index.ts";

export type ClarificationEvent =
  /** The answer as far as it's written, sent each time more of it comes. */
  | { readonly type: "text"; readonly text: string }
  /** The clarification as it's stored once it's answered or failed: the last event. */
  | { readonly type: "ended"; readonly clarification: Clarification };

export type ClarificationEventListener = (event: ClarificationEvent) => void;

/**
 * In-process pub/sub of a clarification's answer as it's written. The answer so far is in no
 * view, so the latest is kept until it ends, for a stream that opens late or a page reloaded.
 */
export interface ClarificationEvents {
  emit(id: ClarificationId, event: ClarificationEvent): void;
  /** Returns the unsubscribe function. */
  subscribe(id: ClarificationId, listener: ClarificationEventListener): () => void;
  /** The answer so far while it's written; null before its first text and once it's ended. */
  latestText(id: ClarificationId): string | null;
}

export const createClarificationEvents = (): ClarificationEvents => {
  const listeners = new Map<ClarificationId, Set<ClarificationEventListener>>();
  const texts = new Map<ClarificationId, string>();
  return {
    emit(id, event) {
      if (event.type === "text") texts.set(id, event.text);
      else texts.delete(id);
      // A copy, so a listener can unsubscribe while being called.
      for (const listener of [...(listeners.get(id) ?? [])]) listener(event);
    },
    subscribe(id, listener) {
      const forId = listeners.get(id) ?? new Set();
      // Wrapped, so subscribing the same function twice gives two independent subscriptions.
      const subscription: ClarificationEventListener = (event) => listener(event);
      forId.add(subscription);
      listeners.set(id, forId);
      return () => {
        forId.delete(subscription);
        if (forId.size === 0 && listeners.get(id) === forId) listeners.delete(id);
      };
    },
    latestText: (id) => texts.get(id) ?? null,
  };
};
