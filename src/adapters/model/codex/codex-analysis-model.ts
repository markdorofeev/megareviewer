import type {
  AnalysisModel,
  Clarifier,
  Logger,
  PassError,
} from "../../../application/ports/index.ts";
import {
  type HarnessRead,
  MAX_SEARCH_ASKS,
  type ModelBilling,
  type ModelError,
  type ModelUsage,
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
  sendsSearch,
  withSearches,
} from "../shared/code-search.ts";
import { callEffort, type Effort } from "../shared/effort.ts";
import { invalidOutput, readerFailed, roundsUsedUp, tooLarge } from "../shared/errors.ts";
import type { FixCheckWindow } from "../shared/fix-check-call.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { clarificationText, createPassModel } from "../shared/pass-model.ts";
import { clarificationMessage } from "../shared/prompts/clarification.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { ANSWER_READ_ROUNDS, renderInput } from "../shared/render-input.ts";
import type { NextCommand } from "../shared/run-command.ts";
import { type ToolCall, toolCallLogger } from "../shared/tool-calls.ts";
import { fromCodexRun, usedTool } from "./codex-errors.ts";
import { type CodexUsage, parseCodexStream, toolCallOf, toolOf } from "./codex-output.ts";
import { afterReads, ReadRequest, servePicks } from "./codex-reads.ts";
import { type CodexRequest, codexInstructions, codexRequest } from "./codex-request.ts";
import { type CodexTranscript, createCodexTranscript } from "./codex-transcript.ts";
import { codexCostUsd, codexModel } from "./models.ts";
import { type CodexRun, createRunCodex, type RunCodex } from "./run-codex.ts";
import { codexVersion } from "./version.ts";

/**
 * Codex reports no count before the call, so the size is estimated from the prompt's UTF-8
 * bytes, high on purpose. A call with a few hundred bytes of ours was about 5,300 tokens of Codex's
 * own, its tools and developer text; on the eval cases (`node evals/calibrate-codex.ts`) the rest
 * was a token per 3.36 to 5.19 bytes.
 */
export const BYTES_PER_TOKEN = 3.0;
export const OVERHEAD_TOKENS = 6_000;

/** Every listed model has 272K tokens; the rest is room for the answer and Codex's turn. */
export const DEFAULT_CONTEXT_WINDOW = 272_000;
const ANSWER_ROOM_TOKENS = 32_000;

export const estimateTokens = (prompt: string): number =>
  OVERHEAD_TOKENS + Math.ceil(Buffer.byteLength(prompt, "utf8") / BYTES_PER_TOKEN);

/** A fix check's prompt, counted as a pass's is, against the model's window less the answer's room. */
export const codexFixCheckWindow = (contextWindow: number | null): FixCheckWindow => ({
  bytesPerToken: BYTES_PER_TOKEN,
  overheadTokens: OVERHEAD_TOKENS,
  maxInputTokens: (contextWindow ?? DEFAULT_CONTEXT_WINDOW) - ANSWER_ROOM_TOKENS,
});

export interface CodexAnalysisModelOptions {
  /** Default: the `codex` on the PATH. */
  readonly run?: RunCodex;
  /** "plan" when Codex is signed in with ChatGPT, which its status says. */
  readonly billing: ModelBilling;
  /** Codex's slug, "gpt-6-luna". */
  readonly model: string;
  /** From Codex's catalog: the model's context window and the efforts it accepts. */
  readonly contextWindow?: number | null;
  readonly efforts?: readonly string[];
  /** Default: each pass's own. One for every pass, only to measure it. */
  readonly effort?: Effort;
  readonly logger: Logger;
  /** The Codex CLI's version, from its status, which names it in transcripts. */
  readonly cliVersion?: string;
}

export interface CodexAnswer {
  /** Parsed from the last message; still untrusted. */
  readonly answer: unknown;
  readonly usage: CodexUsage;
}

/** What one `codex` process gave: its answer, or why there's none. `tool` is the one it was stopped on. */
const answerOf = (
  ran: CodexRun,
  tool: string | null,
): Result<CodexAnswer & { readonly threadId: string | null }, ModelError> => {
  if (tool !== null) return err(usedTool(tool));
  const stream = parseCodexStream(ran.lines);
  // Only the lines that were read are checked; the runner stops reading at the first tool.
  if (stream.tools.length > 0) return err(usedTool(stream.tools.join(", ")));
  const failure = fromCodexRun(ran, stream);
  if (failure !== null) return err(failure);
  if (stream.message === null || stream.usage === null) {
    return err(invalidOutput("Codex ended the turn without an answer"));
  }
  try {
    return ok({
      answer: JSON.parse(stream.message),
      usage: stream.usage,
      threadId: stream.threadId,
    });
  } catch {
    return err(invalidOutput("the answer isn't JSON"));
  }
};

/** Stops a process at the first item that shows a tool, which `onToolCall` is given first. */
const toolWatch = (onToolCall?: (call: ToolCall) => void) => {
  let tool: string | null = null;
  return {
    onLine(line: string): "continue" | "stop" {
      const used = toolCallOf(line);
      if (used !== null) onToolCall?.(used);
      tool = toolOf(line);
      return tool === null ? "continue" : "stop";
    },
    tool: () => tool,
  };
};

/** The request's arguments in the run's directory, written to the transcript as they're made. */
const recordedArgs =
  (request: CodexRequest, transcript: CodexTranscript | undefined) => (dir: string) => {
    const args = request.args(dir);
    transcript?.request(request.files, { args, stdin: request.stdin, env: request.env(dir) });
    return args;
  };

const recordedResume = (
  next: NextCommand,
  request: CodexRequest,
  transcript: CodexTranscript,
): NextCommand => ({
  ...next,
  args: (dir) => {
    const args = next.args(dir);
    transcript.resume({
      args,
      stdin: next.stdin,
      env: request.env(dir),
      ...(next.workDir === undefined ? {} : { workDir: next.workDir }),
    });
    return args;
  },
});

/**
 * Runs one request through Codex. The stream is read as it comes, and the first item that shows a
 * tool kills the process: the answer of a session that used one is never read, so whatever a tool
 * read can't reach the page. `onToolCall` is given that item first.
 */
export const runCodexCall = async (
  run: RunCodex,
  request: CodexRequest,
  onToolCall?: (call: ToolCall) => void,
  transcript?: CodexTranscript,
): Promise<Result<CodexAnswer, ModelError>> => {
  const watch = toolWatch(onToolCall);
  const ran = await run(recordedArgs(request, transcript), {
    ...runOptions(request),
    onLine: watch.onLine,
  });
  transcript?.ran(ran);
  const answered = answerOf(ran, watch.tool());
  return answered.ok
    ? ok({ answer: answered.value.answer, usage: answered.value.usage })
    : answered;
};

const runOptions = (request: CodexRequest) => ({
  stdin: request.stdin,
  files: request.files,
  dirs: request.dirs,
  links: request.links,
  env: request.env,
});

/** A resumed turn reports the thread's counts so far: its own are what it adds. */
const added = (now: CodexUsage, before: CodexUsage | null): CodexUsage =>
  before === null
    ? now
    : {
        inputTokens: Math.max(0, now.inputTokens - before.inputTokens),
        cacheReadTokens: Math.max(0, now.cacheReadTokens - before.cacheReadTokens),
        cacheWriteTokens: Math.max(0, now.cacheWriteTokens - before.cacheWriteTokens),
        outputTokens: Math.max(0, now.outputTokens - before.outputTokens),
      };

/**
 * The passes through the reviewer's own Codex, one `codex exec` process each. Codex can't be given
 * a tool of ours without one that reads the whole disk, so a pass with something to read asks for
 * it in its answer, and its thread is resumed with what it asked for.
 */
export const createCodexAnalysisModel = (options: CodexAnalysisModelOptions): AnalysisModel => {
  const run = options.run ?? createRunCodex();
  const { logger, billing, model, effort } = options;
  const maxInputTokens = (options.contextWindow ?? DEFAULT_CONTEXT_WINDOW) - ANSWER_ROOM_TOKENS;
  const price = codexModel(model)?.price ?? null;

  return createPassModel({
    version: codexVersion(model, effort),
    readsHarness: true,

    async checkSize(input, sizeOptions) {
      const inputTokens =
        estimateTokens(
          codexInstructions(renderInput(input, "answer")) +
            passMessage("intent", undefined, input, undefined, "answer"),
        ) + (sizeOptions?.codeSearch === true ? Math.ceil(SEARCH_ROOM_BYTES / BYTES_PER_TOKEN) : 0);
      logger.debug("Estimated the input", { inputTokens, maxInputTokens });
      return inputTokens > maxInputTokens
        ? err(tooLarge(inputTokens, maxInputTokens))
        : ok({ inputTokens });
    },

    async runPass(pass, given, passOptions) {
      const input = passOptions?.withoutReader === true ? { ...given, harness: null } : given;
      const { harness } = input;
      const passEffort = effort ?? callEffort(passOptions);
      const asks = asksSearch(pass, passOptions);
      // A retry is given what its first answer was, and can't ask.
      const earlier = passOptions?.searched ?? [];
      const request = codexRequest(
        pass,
        renderInput(input, "answer"),
        withSearches(
          passMessage(pass, passOptions?.feedback, input, passOptions?.previous, "answer", asks),
          earlier,
          MAX_SEARCH_ASKS,
        ),
        model,
        {
          ...(options.efforts === undefined ? {} : { efforts: options.efforts }),
          ...(passEffort === undefined ? {} : { effort: passEffort }),
          ...(passOptions?.tour === true ? { tour: true } : {}),
          ...(harness === null ? {} : { reads: true }),
          ...(givesHistory(input) ? { history: true } : {}),
          ...(sendsSearch(passOptions) ? { search: true } : {}),
        },
      );
      logger.debug("Model pass started", {
        pass,
        transport: "codex",
        attempt: passOptions?.feedback ? "retry" : "first",
      });

      const logToolCall = toolCallLogger(logger, { transport: "codex", pass });
      const watch = toolWatch(logToolCall);
      const transcript = createCodexTranscript(options.cliVersion);
      const reads: HarnessRead[] = [];
      const searches: Searched[] = [];
      let searchAsks = 0;
      // Set from `next`, so a holder: TypeScript would narrow a `let` to null.
      const stop: { refused: ModelError | null } = { refused: null };
      const rounds: ReturnType<typeof answerOf>[] = [];
      let asked = 0;
      let thread: string | null = null;
      let before: CodexUsage | null = null;
      await run(recordedArgs(request, transcript), {
        ...runOptions(request),
        onLine: watch.onLine,
        async next(ran) {
          transcript.ran(ran);
          const round = answerOf(ran, watch.tool());
          rounds.push(round);
          if (!round.ok) return null;
          const { usage } = round.value;
          logger.debug("Model round finished", {
            pass,
            round: asked + searchAsks + 1,
            ...added(usage, before),
          });
          before = usage;
          thread ??= round.value.threadId;
          const queries = asks ? searchAsked(round.value.answer) : null;
          if (queries !== null) {
            const ran = await runAsk(queries, passOptions, searchAsks);
            if (!ran.ok || thread === null) {
              stop.refused = ran.ok
                ? readerFailed("Codex gave no thread to go on with")
                : ran.error;
              return null;
            }
            searchAsks += 1;
            searches.push(...ran.value);
            logger.info("Model pass asked to search", {
              pass,
              ask: searchAsks,
              queries: queries.length,
            });
            return recordedResume(
              request.resume(thread, `${searchBlock(ran.value)}\n\n${afterSearch(searchAsks)}`),
              request,
              transcript,
            );
          }
          const ask = ReadRequest.safeParse(round.value.answer);
          if (!ask.success || harness === null || asked >= ANSWER_READ_ROUNDS || thread === null) {
            return null;
          }
          asked += 1;
          const picks = ask.data.answer.read;
          for (const pick of picks) logToolCall({ tool: "read", input: pick });
          const served = servePicks(picks, harness, asked);
          reads.push(...served.reads);
          return recordedResume(
            request.resume(thread, `${served.block}\n\n${afterReads(pass, asked)}`),
            request,
            transcript,
          );
        },
      });
      const read = {
        ...(reads.length > 0 ? { reads } : {}),
        ...(searches.length > 0 ? { searches } : {}),
      };
      const failed = (error: ModelError): Result<never, PassError> => {
        transcript.end(passOptions?.onTranscript, error.message);
        logger.warn("Model pass failed", { pass, kind: error.kind, message: error.message });
        return err({ ...error, ...read });
      };
      if (stop.refused !== null) return failed(stop.refused);

      const answered = rounds.at(-1) ?? err(invalidOutput("Codex didn't run"));
      if (!answered.ok) {
        // A resume that failed for a reason of its own, so the pass can run without the reads.
        return failed(
          (asked > 0 || searchAsks > 0) && answered.error.kind === "unexpected"
            ? searchAsks > 0 && asked === 0
              ? answered.error
              : readerFailed(`After reading: ${answered.error.message}`)
            : answered.error,
        );
      }
      if (ReadRequest.safeParse(answered.value.answer).success && harness !== null) {
        return failed(
          thread === null ? readerFailed("Codex gave no thread to go on with") : roundsUsedUp(),
        );
      }

      // The last turn's counts are the thread's, every round's.
      const usage: ModelUsage = {
        pass,
        ...answered.value.usage,
        costUsd: codexCostUsd(price, answered.value.usage),
        billing,
      };
      transcript.end(passOptions?.onTranscript);
      logger.info("Model pass finished", {
        ...usage,
        transport: "codex",
        model,
        rounds: asked + 1,
      });
      return ok({ answer: answered.value.answer, usage, ...read });
    },
  });
};

/**
 * Questions about a point through Codex: one `codex exec` with the run's instructions file and
 * the union as `--output-schema`, `--ephemeral`. A new thread is a new cache key, so it rarely
 * reads the PR from the cache. It doesn't ask to read: the reading variant would keep the session.
 */
export const createCodexClarifier = (
  options: Omit<CodexAnalysisModelOptions, "contextWindow" | "effort">,
): Clarifier => {
  const run = options.run ?? createRunCodex();
  const { logger, billing, model } = options;
  const price = codexModel(model)?.price ?? null;
  return {
    async clarify(given, shape, point, earlier, question, callOptions) {
      const input = shape.reads ? given : { ...given, harness: null };
      const transcript = createCodexTranscript(options.cliVersion);
      const called = await runCodexCall(
        run,
        codexRequest(
          "clarification",
          renderInput(input, "answer"),
          clarificationMessage(point, earlier, question, "union"),
          model,
          {
            ...(options.efforts === undefined ? {} : { efforts: options.efforts }),
            ...(shape.tour ? { tour: true } : {}),
            ...(givesHistory(input) ? { history: true } : {}),
            ...(shape.search ? { search: true } : {}),
          },
        ),
        toolCallLogger(logger, { transport: "codex", pass: "clarification" }),
        transcript,
      );
      const answer = called.ok ? clarificationText(called.value.answer) : null;
      if (!called.ok || answer === null) {
        const error = called.ok ? invalidOutput("the answer isn't a clarification") : called.error;
        transcript.end(callOptions?.onTranscript, error.message);
        logger.warn("A question about a point failed", {
          kind: error.kind,
          message: error.message,
        });
        return err(error);
      }
      transcript.end(callOptions?.onTranscript);
      return ok({
        answer,
        usage: {
          ...called.value.usage,
          costUsd: codexCostUsd(price, called.value.usage),
          billing,
        },
      });
    },
  };
};
