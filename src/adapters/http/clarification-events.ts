import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  type ClarificationEndEvent,
  type ClarificationTextEvent,
  clarificationEventsRoute,
} from "../../../contracts/index.ts";
import type { ClarificationEvent, ClarificationEvents } from "../../application/events/index.ts";
import type { Logger } from "../../application/ports/index.ts";
import type { UseCases } from "../../application/use-cases/index.ts";
import { errorResponse, summarizeIssues } from "./api-routes.ts";

/** Keeps idle connections from being closed by anything in between. */
const HEARTBEAT_MS = 15_000;

/**
 * Streams a clarification's answer as it's written: the text so far, then `answered` or `failed`
 * with the clarification as stored. One that has ended sends that alone.
 */
export const registerClarificationEventsRoute = (
  app: Hono,
  deps: {
    readonly useCases: UseCases;
    readonly events: ClarificationEvents;
    readonly logger: Logger;
  },
): void => {
  app.get(clarificationEventsRoute.path, async (c) => {
    const params = clarificationEventsRoute.params.safeParse(c.req.param());
    if (!params.success) {
      const message = summarizeIssues("params", params.error);
      return errorResponse(c, { code: "bad-request", message });
    }
    const { id, clarificationId } = params.data;

    // Subscribed before reading it, so an end in between isn't missed.
    const queue: ClarificationEvent[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = deps.events.subscribe(clarificationId, (event) => {
      queue.push(event);
      wake?.();
    });
    const stored = await deps.useCases.getClarification(id, clarificationId);
    if (!stored.ok) {
      unsubscribe();
      return errorResponse(c, stored.error);
    }
    if (stored.value.state !== "answering") {
      queue.unshift({ type: "ended", clarification: stored.value });
    } else {
      const text = deps.events.latestText(clarificationId);
      if (text !== null && !queue.some((event) => event.type === "text")) {
        queue.unshift({ type: "text", text });
      }
    }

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
          } else if (event.type === "text") {
            const data: ClarificationTextEvent = { text: event.text };
            await stream.writeSSE({ event: "text", data: JSON.stringify(data) });
          } else {
            const data: ClarificationEndEvent = { clarification: event.clarification };
            const name = event.clarification.state === "failed" ? "failed" : "answered";
            await stream.writeSSE({ event: name, data: JSON.stringify(data) });
            return;
          }
        }
      } catch (error) {
        deps.logger.error("clarification stream failed", {
          analysisId: id,
          clarificationId,
          error: String(error),
        });
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });
};
