import {
  ClarificationEndEvent,
  ClarificationTextEvent,
  clarificationEventsRoute,
  routePath,
  TOKEN_QUERY_PARAM,
} from "../../../contracts/index.ts";
import type {
  AnalysisId,
  Clarification,
  ClarificationId,
} from "../../../src/domain/review/index.ts";
import type { EventStream } from "./events.ts";

export type ClarificationStreamEvent =
  /** The answer as far as it's written. */
  | { readonly type: "text"; readonly text: string }
  /** The clarification answered or failed, as stored. The stream is closed. */
  | { readonly type: "ended"; readonly clarification: Clarification }
  /** The stream reconnected, after possibly missing its end, or the server refused it. */
  | { readonly type: "lost" };

const parsed = <T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  data: unknown,
): T | null => {
  if (typeof data !== "string") return null;
  try {
    const result = schema.safeParse(JSON.parse(data));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
};

/**
 * Listens to a clarification's answer as it's written, until it ends. A reconnect is reported as
 * lost, since the end may have come meanwhile; the stream that opens then starts with the latest.
 */
export const followClarification = (
  id: AnalysisId,
  clarificationId: ClarificationId,
  token: string,
  onEvent: (event: ClarificationStreamEvent) => void,
  open: (url: string) => EventStream = (url) => new EventSource(url),
): (() => void) => {
  const query = new URLSearchParams({ [TOKEN_QUERY_PARAM]: token });
  const source = open(
    `${routePath(clarificationEventsRoute.path, { id, clarificationId })}?${query}`,
  );
  let closed = false;
  const close = () => {
    closed = true;
    source.close();
  };
  source.addEventListener("error", () => {
    if (!closed) onEvent({ type: "lost" });
  });
  source.addEventListener("text", (event) => {
    const text = parsed(ClarificationTextEvent, event.data);
    if (text !== null) onEvent({ type: "text", text: text.text });
  });
  const ended = (event: { readonly data?: unknown }) => {
    const end = parsed(ClarificationEndEvent, event.data);
    close();
    if (end === null) onEvent({ type: "lost" });
    else onEvent({ type: "ended", clarification: end.clarification });
  };
  source.addEventListener("answered", ended);
  source.addEventListener("failed", ended);
  return () => {
    if (!closed) close();
  };
};
