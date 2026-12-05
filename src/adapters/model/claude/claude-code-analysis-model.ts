import type { AnalysisModel, Logger } from "../../../application/ports/index.ts";
import type { ModelBilling, ModelUsage } from "../../../domain/review/index.ts";
import { err, ok } from "../../../domain/shared/index.ts";
import { callEffort, type Effort } from "../shared/effort.ts";
import { tooLarge } from "../shared/errors.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { createPassModel, parseAnswer } from "../shared/pass-model.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import { toolCallLogger } from "../shared/tool-calls.ts";
import { runStructuredCall } from "./claude-code-call.ts";
import { claudeCodeSystemPrompt, passCall } from "./claude-code-request.ts";
import { readManagedMcpServers } from "./managed-mcp.ts";
import { claudeModel } from "./models.ts";
import { MAX_INPUT_TOKENS, MODEL } from "./request.ts";
import { createRunClaude, type RunClaude } from "./run-claude.ts";
import { claudeCodeVersion } from "./version.ts";

export interface ClaudeCodeAnalysisModelOptions {
  /** Default: the `claude` on the PATH. */
  readonly run?: RunClaude;
  /** "plan" when Claude Code is signed in to a Claude plan, which its status says. */
  readonly billing: ModelBilling;
  readonly maxInputTokens?: number;
  /** Default: MODEL. */
  readonly model?: string;
  /** Default: each pass's own. One for every pass, only to measure it, as the evals' --effort does. */
  readonly effort?: Effort;
  readonly logger: Logger;
  /** Default: read from the organization's `managed-mcp.json`, when there is one. */
  readonly managedMcpServers?: readonly string[] | null;
}

/**
 * Claude Code has no token count, so the size is estimated from the prompt's UTF-8 bytes. On the
 * eval cases (`node evals/calibrate-claude-code.ts`) a prompt was about 1,550 tokens of Claude
 * Code's own, mostly the answer's schema as a tool, plus a token per 2.06 bytes; these round
 * both toward more tokens. Claude Code's own "prompt is too long" is the backstop.
 */
export const BYTES_PER_TOKEN = 1.9;
export const OVERHEAD_TOKENS = 2_000;

export const estimateTokens = (prompt: string): number =>
  OVERHEAD_TOKENS + Math.ceil(Buffer.byteLength(prompt, "utf8") / BYTES_PER_TOKEN);

/**
 * The five passes through the reviewer's own Claude Code, one `claude -p` process each. The PR
 * data is in the system prompt, the one place Claude Code caches across processes.
 */
export const createClaudeCodeAnalysisModel = (
  options: ClaudeCodeAnalysisModelOptions,
): AnalysisModel => {
  const run = options.run ?? createRunClaude();
  const { logger, billing } = options;
  const model = options.model ?? MODEL;
  const maxInputTokens =
    options.maxInputTokens ?? claudeModel(model)?.maxInputTokens ?? MAX_INPUT_TOKENS;
  const { effort } = options;
  // Read once per model, which is made per run, so a config deployed later needs no restart.
  const managedMcpServers =
    options.managedMcpServers === undefined ? readManagedMcpServers() : options.managedMcpServers;
  if (managedMcpServers !== null) {
    logger.debug("Denying the organization's managed MCP servers", { managedMcpServers });
  }

  return createPassModel({
    version: claudeCodeVersion(model, effort),
    readsHarness: true,

    async checkSize(input) {
      const inputTokens = estimateTokens(
        claudeCodeSystemPrompt(renderInput(input), givesHistory(input)) +
          passMessage("intent", undefined, input),
      );
      logger.debug("Estimated the input", { inputTokens, maxInputTokens });
      return inputTokens > maxInputTokens
        ? err(tooLarge(inputTokens, maxInputTokens))
        : ok({ inputTokens });
    },

    async runPass(pass, given, passOptions) {
      const input = passOptions?.withoutReader === true ? { ...given, harness: null } : given;
      const call = passCall(
        pass,
        renderInput(input),
        passMessage(pass, passOptions?.feedback, input, passOptions?.previous),
        model,
        effort ?? callEffort(passOptions),
        passOptions?.tour,
        input.harness?.contents ?? null,
        givesHistory(input),
      );
      logger.debug("Model pass started", {
        pass,
        transport: "claude-code",
        attempt: passOptions?.feedback ? "retry" : "first",
      });

      const called = await runStructuredCall(run, {
        ...call,
        managedMcpServers,
        onPlan: billing === "plan",
        onToolCall: toolCallLogger(logger, { transport: "claude-code", pass }),
        // What Claude Code's validator refuses, Zod may take: a missing nullable, an unknown field.
        takes: (answer) => {
          const parsed = parseAnswer(answer);
          return parsed.ok && parsed.value.pass === pass;
        },
        ...(passOptions?.onAnswering === undefined ? {} : { onAnswering: passOptions.onAnswering }),
        ...(passOptions?.onPartial === undefined ? {} : { onPartial: passOptions.onPartial }),
        ...(passOptions?.onTranscript === undefined
          ? {}
          : { onTranscript: passOptions.onTranscript }),
      });
      if (!called.ok) {
        logger.warn("Model pass failed", {
          pass,
          kind: called.error.kind,
          message: called.error.message,
        });
        return err(called.error);
      }

      const { result, version, models } = called.value;
      const others = models.filter((served) => served !== model);
      if (others.length > 0) {
        logger.warn("Model pass answered by another model", { pass, model, served: others });
      }
      const usage: ModelUsage = {
        pass,
        inputTokens: result.inputTokens,
        cacheReadTokens: result.cacheReadTokens,
        cacheWriteTokens: result.cacheWriteTokens,
        outputTokens: result.outputTokens,
        costUsd: result.costUsd,
        billing,
      };
      logger.info("Model pass finished", {
        ...usage,
        transport: "claude-code",
        claudeCode: version,
        stopReason: result.stopReason,
      });
      const { reads, session } = called.value;
      if (session.stopped) {
        logger.info("Took an answer Claude Code refused, and stopped its session", { pass });
      }
      return ok({
        answer: called.value.answer,
        usage,
        session,
        ...(reads.length > 0 ? { reads } : {}),
      });
    },
  });
};
