import Anthropic from "@anthropic-ai/sdk";
import {
  type AnalysisInput,
  type AnalysisModel,
  type Clarifier,
  type Logger,
  MAX_READ_ROUNDS,
  type PassError,
  type PassOptions,
} from "../../../application/ports/index.ts";
import {
  type HarnessRead,
  MAX_SEARCH_ASKS,
  type ModelError,
  type Searched,
} from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import {
  afterSearch,
  asksSearch,
  runAsk,
  SEARCH_ROOM_BYTES,
  searchAsked,
  searchBlock,
  withSearches,
} from "../shared/code-search.ts";
import { callEffort, type Effort, type ModelTask } from "../shared/effort.ts";
import {
  invalidOutput,
  maxTokens,
  readerFailed,
  readTooMuch,
  refusal,
  roundsUsedUp,
  tooLarge,
} from "../shared/errors.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { createPassModel } from "../shared/pass-model.ts";
import { answerJson } from "../shared/prompted-answer.ts";
import { clarificationMessage } from "../shared/prompts/clarification.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import { toolCallLogger } from "../shared/tool-calls.ts";
import { answerEntries, apiTranscript, failureEntries } from "./claude-transcript.ts";
import { fromSdkError, isRefusedRequest } from "./errors.ts";
import {
  type ApiUsage,
  addUsage,
  answerText,
  apiUsage,
  type Message,
  toolUses,
} from "./message.ts";
import { serveRead } from "./read-file.ts";
import {
  afterReading,
  apiLimits,
  countTokensRequest,
  MODEL,
  passRequest,
  type ReadRound,
} from "./request.ts";
import { apiVersion } from "./version.ts";

/** Hits are counted at Claude Code's estimate: the room is reserved before any is known. */
const SEARCH_BYTES_PER_TOKEN = 1.9;

export interface ClaudeAnalysisModelOptions {
  /** Default: new Anthropic(), which resolves ANTHROPIC_API_KEY or an `ant auth login` profile. */
  readonly client?: Anthropic;
  readonly maxInputTokens?: number;
  /** Default: MODEL. */
  readonly model?: string;
  readonly logger: Logger;
}

/** Calls with the passes' prefix on the API, on one client and model. */
const apiCaller = (options: ClaudeAnalysisModelOptions) => {
  const client = options.client ?? new Anthropic();
  const model = options.model ?? MODEL;
  const limits = apiLimits(model);
  const { logger } = options;

  /**
   * One call with the run's prefix: a round for each of the reader's turns and one for the
   * answer, its text as the last round wrote it.
   */
  const ask = async (
    task: ModelTask,
    input: AnalysisInput,
    message: string,
    effort: Effort | undefined,
    options:
      | Pick<
          PassOptions,
          "onAnswering" | "onPartial" | "onTranscript" | "search" | "searched" | "codeSearch"
        >
      | undefined,
    /** The pass can ask to search. */
    asks = false,
  ): Promise<
    Result<{ text: string; usage: ApiUsage; reads: HarnessRead[]; searches: Searched[] }, PassError>
  > => {
    const { harness } = input;
    const request = passRequest(
      task,
      renderInput(input),
      message,
      model,
      harness !== null,
      effort,
      givesHistory(input),
      asks,
    );
    const rounds: ReadRound[] = [];
    const logToolCall = toolCallLogger(logger, { transport: "api", pass: task });
    const reads: HarnessRead[] = [];
    const searches: Searched[] = [];
    let searchAsks = 0;
    const failed = (error: ModelError): Result<never, PassError> =>
      err({
        ...error,
        ...(reads.length > 0 ? { reads } : {}),
        ...(searches.length > 0 ? { searches } : {}),
      });

    let total: ApiUsage | null = null;
    let written = "";
    for (;;) {
      const sent = afterReading(request, rounds);
      // The answer's first event comes once the prompt is read, and so cached.
      const stream = client.beta.messages.stream(sent).on("streamEvent", (event) => {
        if (event.type === "message_start") {
          if (rounds.length === 0) options?.onAnswering?.();
          // The answer is the last round's text: each round starts it again.
          written = "";
        }
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          written += event.delta.text;
          options?.onPartial?.(written);
        }
      });
      let message: Message;
      try {
        message = await stream.finalMessage();
      } catch (error) {
        options?.onTranscript?.(apiTranscript(sent, failureEntries(error, stream.currentMessage)));
        const sdkError = fromSdkError(error);
        // The same request without what was read was taken the round before.
        const modelError =
          rounds.length > 0 && isRefusedRequest(error)
            ? readerFailed(`The API refused what it read: ${sdkError.message}`)
            : sdkError;
        logger.warn("Model pass failed", {
          pass: task,
          kind: modelError.kind,
          message: modelError.message,
        });
        return failed(modelError);
      }

      const used = apiUsage(message, logger);
      total = total === null ? used : addUsage(total, used);
      logger.debug("Model round finished", { pass: task, round: rounds.length + 1, ...used });
      for (const { name, input: toolInput } of toolUses(message)) {
        logToolCall({ tool: name, input: toolInput });
      }

      const reading = harness !== null && message.stop_reason === "tool_use";
      const queries =
        asks && message.stop_reason === "end_turn"
          ? searchAsked(answerJson(answerText(message)))
          : null;
      if (queries !== null) {
        const ran = await runAsk(queries, options, searchAsks);
        if (!ran.ok) {
          options?.onTranscript?.(apiTranscript(sent, answerEntries(message)));
          return failed(ran.error);
        }
        searchAsks += 1;
        searches.push(...ran.value);
        logger.info("Model pass asked to search", {
          pass: task,
          ask: searchAsks,
          queries: queries.length,
        });
        // The ask as the assistant's turn, the hits as the user's: the conversation goes on.
        rounds.push({
          asked: message.content,
          given: [
            { type: "text", text: `${searchBlock(ran.value)}\n\n${afterSearch(searchAsks)}` },
          ],
        });
        continue;
      }
      if (reading && rounds.length - searchAsks < MAX_READ_ROUNDS) {
        const served = toolUses(message).map((use) =>
          serveRead(use, harness.contents, rounds.length + 1),
        );
        reads.push(...served.flatMap(({ read }) => (read === null ? [] : [read])));
        rounds.push({ asked: message.content, given: served.map(({ result }) => result) });
        continue;
      }
      options?.onTranscript?.(apiTranscript(sent, answerEntries(message)));

      logger.info("Model pass finished", {
        pass: task,
        ...total,
        model: message.model,
        stopReason: message.stop_reason,
        rounds: rounds.length + 1,
      });

      if (message.stop_reason === "refusal") {
        return failed(refusal(message.stop_details?.category ?? null));
      }
      if (message.stop_reason === "max_tokens") return failed(maxTokens(limits.maxTokens));
      if (reading) return failed(roundsUsedUp());
      if (rounds.length > 0 && message.stop_reason === "model_context_window_exceeded") {
        return failed(readTooMuch());
      }
      return ok({ text: answerText(message), usage: total, reads, searches });
    }
  };
  return { client, model, limits, logger, ask };
};

/**
 * The five passes on the Anthropic API, with the PR data shared through the prompt cache. A pass
 * with something to read asks for files in rounds, and megareviewer serves them from the run's own.
 */
export const createClaudeAnalysisModel = (options: ClaudeAnalysisModelOptions): AnalysisModel => {
  const { client, model, limits, logger, ask } = apiCaller(options);
  const maxInputTokens = options.maxInputTokens ?? limits.maxInputTokens;

  return createPassModel({
    version: apiVersion(model),
    readsHarness: true,

    async checkSize(input, sizeOptions) {
      const request = passRequest(
        "intent",
        renderInput(input),
        passMessage("intent", undefined, input),
        model,
        input.harness !== null,
        undefined,
        givesHistory(input),
      );
      let inputTokens: number;
      try {
        ({ input_tokens: inputTokens } = await client.beta.messages.countTokens(
          countTokensRequest(request),
        ));
      } catch (error) {
        return err(fromSdkError(error));
      }
      if (sizeOptions?.codeSearch === true) {
        inputTokens += Math.ceil(SEARCH_ROOM_BYTES / SEARCH_BYTES_PER_TOKEN);
      }
      logger.debug("Measured the input", { inputTokens, maxInputTokens });
      return inputTokens > maxInputTokens
        ? err(tooLarge(inputTokens, maxInputTokens))
        : ok({ inputTokens });
    },

    async runPass(pass, given, passOptions) {
      const input = passOptions?.withoutReader === true ? { ...given, harness: null } : given;
      logger.debug("Model pass started", {
        pass,
        attempt: passOptions?.feedback ? "retry" : "first",
      });
      const asks = asksSearch(pass, passOptions);
      const asked = await ask(
        pass,
        input,
        withSearches(
          passMessage(pass, passOptions?.feedback, input, passOptions?.previous, "tool", asks),
          passOptions?.searched ?? [],
          MAX_SEARCH_ASKS,
        ),
        callEffort(passOptions),
        passOptions,
        asks,
      );
      if (!asked.ok) return asked;
      const { text, usage, reads, searches } = asked.value;
      const answer = answerJson(text);
      const read = {
        ...(reads.length > 0 ? { reads } : {}),
        ...(searches.length > 0 ? { searches } : {}),
      };
      if (answer === undefined) {
        return err({ ...invalidOutput("the answer isn't one JSON object"), ...read });
      }
      return ok({ answer, usage: { pass, ...usage }, ...read });
    },
  });
};

/**
 * Questions about a point on the API: `passRequest`'s request, its system, the PR message with its
 * breakpoint and the reader tool as the run's passes sent them, and the question as the task. The
 * answer is text, streamed as it's written.
 */
export const createClaudeClarifier = (options: ClaudeAnalysisModelOptions): Clarifier => {
  const { ask } = apiCaller(options);
  return {
    async clarify(given, shape, point, earlier, question, callOptions) {
      const input = shape.reads ? given : { ...given, harness: null };
      const asked = await ask(
        "clarification",
        input,
        clarificationMessage(point, earlier, question, "text"),
        undefined,
        callOptions,
      );
      if (!asked.ok) return asked;
      const { text, usage, reads } = asked.value;
      const answer = text.trim();
      if (answer === "") {
        return err({
          ...invalidOutput("the answer is empty"),
          ...(reads.length > 0 ? { reads } : {}),
        });
      }
      return ok({ answer, usage, ...(reads.length > 0 ? { reads } : {}) });
    },
  };
};
