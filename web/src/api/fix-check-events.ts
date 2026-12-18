import {
  FixCheckEvent,
  fixCheckEventsRoute,
  routePath,
  TOKEN_QUERY_PARAM,
} from "../../../contracts/index.ts";
import type { AnalysisId, FixCheck } from "../../../src/domain/review/index.ts";
import type { EventStream } from "./events.ts";

export type FixCheckStreamEvent =
  /** A thread's check as stored: started, done or failed. */
  | { readonly type: "check"; readonly check: FixCheck }
  /** No check runs any more. The stream is closed. */
  | { readonly type: "idle" }
  /** The stream reconnected, after possibly missing a landing, or the server refused it. */
  | { readonly type: "lost" };

const parsedCheck = (data: unknown): FixCheck | null => {
  if (typeof data !== "string") return null;
  try {
    const event = FixCheckEvent.safeParse(JSON.parse(data));
    return event.success ? event.data.check : null;
  } catch {
    return null;
  }
};

/**
 * Listens to an analysis's fix checks as each starts and lands, until none runs. A reconnect is
 * reported as lost; the stream that opens then starts with the checks as stored.
 */
export const followFixChecks = (
  id: AnalysisId,
  token: string,
  onEvent: (event: FixCheckStreamEvent) => void,
  open: (url: string) => EventStream = (url) => new EventSource(url),
): (() => void) => {
  const query = new URLSearchParams({ [TOKEN_QUERY_PARAM]: token });
  const source = open(`${routePath(fixCheckEventsRoute.path, { id })}?${query}`);
  let closed = false;
  const close = () => {
    closed = true;
    source.close();
  };
  source.addEventListener("error", () => {
    if (!closed) onEvent({ type: "lost" });
  });
  source.addEventListener("check", (event) => {
    const check = parsedCheck(event.data);
    if (check !== null) onEvent({ type: "check", check });
  });
  source.addEventListener("idle", () => {
    close();
    onEvent({ type: "idle" });
  });
  return () => {
    if (!closed) close();
  };
};
