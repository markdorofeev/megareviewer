import type { Hono } from "hono";
import { transcriptRoute } from "../../../contracts/index.ts";
import type { UseCases } from "../../application/use-cases/index.ts";
import { errorResponse, summarizeIssues } from "./api-routes.ts";

/** Serves a model call's transcript as plain text, for the browser to show as it is. */
export const registerTranscriptRoute = (app: Hono, useCases: UseCases): void => {
  app.get(transcriptRoute.path, async (c) => {
    const params = transcriptRoute.params.safeParse(c.req.param());
    if (!params.success) {
      return errorResponse(c, {
        code: "bad-request",
        message: summarizeIssues("params", params.error),
      });
    }
    const text = await useCases.getTranscript(params.data.id, params.data.transcript);
    if (!text.ok) return errorResponse(c, text.error);
    return c.body(text.value, 200, {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": "inline",
      // A transcript never changes once written.
      "cache-control": "private, max-age=3600",
    });
  });
};
