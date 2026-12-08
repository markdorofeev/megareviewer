import type { Clarifier } from "../../../application/ports/index.ts";
import { answerSoFar } from "../../../domain/review/index.ts";
import { err, ok } from "../../../domain/shared/index.ts";
import { invalidOutput } from "../shared/errors.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { clarificationText } from "../shared/pass-model.ts";
import { clarificationMessage } from "../shared/prompts/clarification.ts";
import { renderInput } from "../shared/render-input.ts";
import { toolCallLogger } from "../shared/tool-calls.ts";
import type { ClaudeCodeAnalysisModelOptions } from "./claude-code-analysis-model.ts";
import { runStructuredCall } from "./claude-code-call.ts";
import { passCall } from "./claude-code-request.ts";
import { readManagedMcpServers } from "./managed-mcp.ts";
import { MODEL } from "./request.ts";
import { createRunClaude } from "./run-claude.ts";

/**
 * Questions about a point through Claude Code: a `claude -p` each, with the run's system prompt
 * file, schema, tools and reader directory, as `passCall` builds a pass's, so it reads the PR from
 * the cache the run wrote. Its answer streams in the union's clarification variant.
 */
export const createClaudeCodeClarifier = (
  options: Omit<ClaudeCodeAnalysisModelOptions, "effort" | "maxInputTokens">,
): Clarifier => {
  const run = options.run ?? createRunClaude();
  const { logger, billing } = options;
  const model = options.model ?? MODEL;
  return {
    async clarify(given, shape, point, earlier, question, callOptions) {
      const input = shape.reads ? given : { ...given, harness: null };
      const call = passCall(
        "clarification",
        renderInput(input),
        clarificationMessage(point, earlier, question, "union"),
        model,
        undefined,
        shape.tour,
        input.harness?.contents ?? null,
        givesHistory(input),
        shape.search,
      );
      const managedMcpServers =
        options.managedMcpServers === undefined
          ? readManagedMcpServers()
          : options.managedMcpServers;
      const onPartial = callOptions?.onPartial;
      const called = await runStructuredCall(run, {
        ...call,
        managedMcpServers,
        onPlan: billing === "plan",
        onToolCall: toolCallLogger(logger, { transport: "claude-code", pass: "clarification" }),
        takes: (answer) => clarificationText(answer) !== null,
        ...(onPartial === undefined ? {} : { onPartial: (text) => onPartial(answerSoFar(text)) }),
        ...(callOptions?.onTranscript === undefined
          ? {}
          : { onTranscript: callOptions.onTranscript }),
      });
      if (!called.ok) {
        logger.warn("A question about a point failed", {
          kind: called.error.kind,
          message: called.error.message,
        });
        return err(called.error);
      }
      const { result, reads, session } = called.value;
      const answer = clarificationText(called.value.answer);
      if (answer === null) {
        return err({ ...invalidOutput("the answer isn't a clarification"), reads, session });
      }
      return ok({
        answer,
        usage: {
          inputTokens: result.inputTokens,
          cacheReadTokens: result.cacheReadTokens,
          cacheWriteTokens: result.cacheWriteTokens,
          outputTokens: result.outputTokens,
          costUsd: result.costUsd,
          billing,
        },
        session,
        ...(reads.length > 0 ? { reads } : {}),
      });
    },
  };
};
