import type { AnalysisModel, Logger, PassError } from "../../../application/ports/index.ts";
import {
  type HarnessRead,
  MAX_SEARCH_ASKS,
  type ModelBilling,
  type ModelSession,
  type ModelUsage,
  type Searched,
  type Transcript,
} from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import {
  asksSearch,
  joinTranscripts,
  runAsk,
  SEARCH_ROOM_BYTES,
  searchAsked,
  sendsSearch,
  withSearches,
} from "../shared/code-search.ts";
import { callEffort, type Effort } from "../shared/effort.ts";
import { invalidOutput, tooLarge } from "../shared/errors.ts";
import type { FixCheckWindow } from "../shared/fix-check-call.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { createPassModel, parseAnswer } from "../shared/pass-model.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import { toolCallLogger } from "../shared/tool-calls.ts";
import { runStructuredCall, type StructuredAnswer } from "./claude-code-call.ts";
import { claudeCodeSystemPrompt, passCall } from "./claude-code-request.ts";
import { joinSessions } from "./claude-code-rounds.ts";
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

/** A fix check's prompt, counted as a pass's is, against the same model's limit. */
export const claudeCodeFixCheckWindow = (model: string = MODEL): FixCheckWindow => ({
  bytesPerToken: BYTES_PER_TOKEN,
  overheadTokens: OVERHEAD_TOKENS,
  maxInputTokens: claudeModel(model)?.maxInputTokens ?? MAX_INPUT_TOKENS,
});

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

    async checkSize(input, sizeOptions) {
      const inputTokens =
        estimateTokens(
          claudeCodeSystemPrompt(renderInput(input), givesHistory(input)) +
            passMessage("intent", undefined, input),
        ) + (sizeOptions?.codeSearch === true ? Math.ceil(SEARCH_ROOM_BYTES / BYTES_PER_TOKEN) : 0);
      logger.debug("Estimated the input", { inputTokens, maxInputTokens });
      return inputTokens > maxInputTokens
        ? err(tooLarge(inputTokens, maxInputTokens))
        : ok({ inputTokens });
    },

    async runPass(pass, given, passOptions) {
      const input = passOptions?.withoutReader === true ? { ...given, harness: null } : given;
      const asks = asksSearch(pass, passOptions);
      const task = passMessage(
        pass,
        passOptions?.feedback,
        input,
        passOptions?.previous,
        "tool",
        asks,
      );
      // A retry is given what its first answer was, and can't ask.
      const earlier = passOptions?.searched ?? [];
      logger.debug("Model pass started", {
        pass,
        transport: "claude-code",
        attempt: passOptions?.feedback ? "retry" : "first",
      });

      const rounds: StructuredAnswer[] = [];
      const sessions: ModelSession[] = [];
      const transcripts: Transcript[] = [];
      const reads: HarnessRead[] = [];
      const searches: Searched[] = [];
      const gaps: number[] = [];
      const ended = (failure: string | null = null) => {
        const joined = joinTranscripts(transcripts);
        if (joined === null) return;
        passOptions?.onTranscript?.(
          failure === null
            ? joined
            : {
                ...joined,
                entries: [...joined.entries, { kind: "transport", label: "error", text: failure }],
              },
        );
      };
      const failed = (error: PassError): Result<never, PassError> => {
        const session = joinSessions(
          [...sessions, ...(error.session === undefined ? [] : [error.session])],
          gaps,
        );
        const all = [...reads, ...(error.reads ?? [])];
        logger.warn("Model pass failed", { pass, kind: error.kind, message: error.message });
        return err({
          ...error,
          ...(all.length > 0 ? { reads: all } : {}),
          ...(searches.length > 0 ? { searches } : {}),
          ...(session === undefined ? {} : { session }),
        });
      };
      for (;;) {
        const asked = rounds.length;
        const call = passCall(
          pass,
          renderInput(input),
          withSearches(
            task,
            [...earlier, ...searches],
            earlier.length > 0 ? MAX_SEARCH_ASKS : asked,
          ),
          model,
          effort ?? callEffort(passOptions),
          passOptions?.tour,
          input.harness?.contents ?? null,
          givesHistory(input),
          sendsSearch(passOptions),
        );
        const called = await runStructuredCall(run, {
          ...call,
          managedMcpServers,
          onPlan: billing === "plan",
          onToolCall: toolCallLogger(logger, { transport: "claude-code", pass }),
          // What Claude Code's validator refuses, Zod may take: a missing nullable, an unknown field.
          takes: (answer) => {
            const parsed = parseAnswer(answer);
            return (
              (parsed.ok && parsed.value.pass === pass) || (asks && searchAsked(answer) !== null)
            );
          },
          ...(asked > 0 || passOptions?.onAnswering === undefined
            ? {}
            : { onAnswering: passOptions.onAnswering }),
          ...(passOptions?.onPartial === undefined ? {} : { onPartial: passOptions.onPartial }),
          onTranscript: (transcript) => transcripts.push(transcript),
        });
        if (!called.ok) {
          ended(called.error.message);
          return failed(called.error);
        }
        rounds.push(called.value);
        sessions.push(called.value.session);
        reads.push(...called.value.reads);
        const queries = asks ? searchAsked(called.value.answer) : null;
        if (queries === null) break;
        const ran = await runAsk(queries, passOptions, asked);
        if (!ran.ok) {
          ended(ran.error.message);
          return failed(ran.error);
        }
        logger.info("Model pass asked to search", {
          pass,
          ask: asked + 1,
          queries: queries.length,
        });
        searches.push(...ran.value);
        gaps.push(ran.value.reduce((longest, one) => Math.max(longest, one.durationMs), 0));
      }
      ended();

      const last = rounds.at(-1);
      if (last === undefined) return failed(invalidOutput("Claude Code didn't run"));
      const others = [...new Set(rounds.flatMap((round) => round.models))].filter(
        (served) => served !== model,
      );
      if (others.length > 0) {
        logger.warn("Model pass answered by another model", { pass, model, served: others });
      }
      const sum = (count: (round: StructuredAnswer) => number) =>
        rounds.reduce((total, round) => total + count(round), 0);
      const usage: ModelUsage = {
        pass,
        inputTokens: sum((round) => round.result.inputTokens),
        cacheReadTokens: sum((round) => round.result.cacheReadTokens),
        cacheWriteTokens: sum((round) => round.result.cacheWriteTokens),
        outputTokens: sum((round) => round.result.outputTokens),
        costUsd: sum((round) => round.result.costUsd),
        billing,
      };
      logger.info("Model pass finished", {
        ...usage,
        transport: "claude-code",
        claudeCode: last.version,
        stopReason: last.result.stopReason,
        ...(rounds.length > 1 ? { rounds: rounds.length } : {}),
      });
      const session = joinSessions(sessions, gaps);
      if (session?.stopped === true) {
        logger.info("Took an answer Claude Code refused, and stopped its session", { pass });
      }
      return ok({
        answer: last.answer,
        usage,
        ...(session === undefined ? {} : { session }),
        ...(reads.length > 0 ? { reads } : {}),
        ...(searches.length > 0 ? { searches } : {}),
      });
    },
  });
};
