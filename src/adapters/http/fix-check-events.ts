import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  type FixCheckEvent as FixCheckData,
  fixCheckEventsRoute,
} from "../../../contracts/index.ts";
import type { FixCheckEvent, FixCheckEvents } from "../../application/events/index.ts";
import type { Logger } from "../../application/ports/index.ts";
import type { UseCases } from "../../application/use-cases/index.ts";
import { errorResponse, summarizeIssues } from "./api-routes.ts";

/** Keeps idle connections from being closed by anything in between. */
const HEARTBEAT_MS = 15_000;

/**
 * Streams an analysis's fix checks as each starts and lands, then `idle` once none runs. A stream
 * opened late starts with the checks stored for the current last review, so a reload follows the
 * round again.
 */
export const registerFixCheckEventsRoute = (
  app: Hono,
  deps: {
    readonly useCases: UseCases;
    readonly events: FixCheckEvents;
    readonly logger: Logger;
  },
): void => {
  app.get(fixCheckEventsRoute.path, async (c) => {
    const params = fixCheckEventsRoute.params.safeParse(c.req.param());
    if (!params.success) {
      const message = summarizeIssues("params", params.error);
      return errorResponse(c, { code: "bad-request", message });
    }
    const { id } = params.data;

    // Subscribed before reading, so a check landing in between isn't missed.
    const queue: FixCheckEvent[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = deps.events.subscribe(id, (event) => {
      queue.push(event);
      wake?.();
    });
    const stored = await deps.useCases.storedFixChecks(id);
    if (!stored.ok) {
      unsubscribe();
      return errorResponse(c, stored.error);
    }
    queue.unshift(...stored.value.map((check): FixCheckEvent => ({ type: "check", check })));
    if (!deps.useCases.checkingFixes(id)) queue.push({ type: "idle" });

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => wake?.());
      const heartbeat = setInterval(() => void stream.write(": heartbeat\n\n"), HEARTBEAT_MS);
      try {
        while (!stream.aborted) {
          const event = queue.shift();
          if (event === undefined) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            wake = null;
          } else if (event.type === "check") {
            const data: FixCheckData = { check: event.check };
            await stream.writeSSE({ event: "check", data: JSON.stringify(data) });
          } else {
            await stream.writeSSE({ event: "idle", data: "{}" });
            return;
          }
        }
      } catch (error) {
        deps.logger.error("fix check stream failed", { analysisId: id, error: String(error) });
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });
};
