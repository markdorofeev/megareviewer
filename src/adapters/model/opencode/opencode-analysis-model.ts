import { z } from "zod";
import {
  type AnalysisModel,
  type Clarifier,
  type InputHarness,
  type Logger,
  MAX_READ_ROUNDS,
  type PassError,
} from "../../../application/ports/index.ts";
import {
  type HarnessRead,
  MAX_SEARCH_ASKS,
  type ModelError,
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
  withSearches,
} from "../shared/code-search.ts";
import { callEffort, type Effort } from "../shared/effort.ts";
import { invalidOutput, readerFailed, roundsUsedUp, tooLarge } from "../shared/errors.ts";
import type { FixCheckWindow } from "../shared/fix-check-call.ts";
import { givesHistory } from "../shared/history-refs.ts";
import { createPassModel } from "../shared/pass-model.ts";
import { answerJson, passText } from "../shared/prompted-answer.ts";
import { clarificationMessage } from "../shared/prompts/clarification.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import { type ToolCall, toolCallLogger } from "../shared/tool-calls.ts";
import { createHarnessDirectories } from "./harness-directory.ts";
import type { OpencodeClient, OpencodeHttpError } from "./opencode-client.ts";
import { fromHttpError, fromTurn, readingFailure, usedTool } from "./opencode-errors.ts";
import {
  type OpencodeTokens,
  type PassHarness,
  readTurn,
  SessionMessages,
} from "./opencode-output.ts";
import { type OpencodeRequest, opencodeRequest, prEntry } from "./opencode-request.ts";
import { opencodeTranscript } from "./opencode-transcript.ts";
import { opencodeVersion } from "./version.ts";

/**
 * opencode gives no count before the call, and the tokenizer is whichever the model has, so the
 * size is estimated from the prompt's UTF-8 bytes at Claude's rate, the densest measured (2.06
 * bytes a token on the eval cases), high on purpose. opencode's own blocks and its one tool were
 * about 1,000 tokens.
 */
export const BYTES_PER_TOKEN = 1.9;
export const OVERHEAD_TOKENS = 2_000;
/** For a model the list gives no context size for, as for Claude's own transports. */
export const DEFAULT_CONTEXT_TOKENS = 400_000;
const ANSWER_ROOM_TOKENS = 32_000;
const PASS_TIMEOUT_MS = 10 * 60 * 1000;
/** How often a pass that reads is looked at while it runs, for the rounds it has used. */
const ROUNDS_POLL_MS = 2_000;
/** More than any pass has, so a page that never ends isn't followed forever. */
const MAX_MESSAGE_PAGES = 50;

export const estimateTokens = (prompt: string): number =>
  OVERHEAD_TOKENS + Math.ceil(Buffer.byteLength(prompt, "utf8") / BYTES_PER_TOKEN);

/** A fix check's prompt, counted as a pass's is, against the model's context less the answer's room. */
export const opencodeFixCheckWindow = (contextTokens: number | null): FixCheckWindow => ({
  bytesPerToken: BYTES_PER_TOKEN,
  overheadTokens: OVERHEAD_TOKENS,
  maxInputTokens: (contextTokens ?? DEFAULT_CONTEXT_TOKENS) - ANSWER_ROOM_TOKENS,
});

const Created = z.object({ data: z.object({ id: z.string().regex(/^ses/) }).loose() });

export interface OpencodeAnswer {
  /** Parsed from the answer's text, or the text itself for a call answered in text; untrusted. */
  readonly answer: unknown;
  readonly tokens: OpencodeTokens;
  readonly costUsd: number;
  /** What it read of the harness, in order. */
  readonly reads: readonly HarnessRead[];
}

/** A session's messages, oldest first, from every page. */
const messagesOf = async (
  client: OpencodeClient,
  id: string,
): Promise<Result<unknown, OpencodeHttpError>> => {
  const data: unknown[] = [];
  let query = "order=asc&limit=200";
  for (let page = 0; page < MAX_MESSAGE_PAGES; page += 1) {
    const read = await client.request("GET", `/api/session/${id}/message?${query}`);
    if (!read.ok) return read;
    const messages = SessionMessages.safeParse(read.value);
    // The turn's reader says what's wrong with it.
    if (!messages.success) return ok(read.value);
    data.push(...messages.data.data);
    const next = messages.data.cursor?.next;
    if (next == null || messages.data.data.length === 0) return ok({ data });
    query = `cursor=${encodeURIComponent(next)}&limit=200`;
  }
  // Read only in part, a session can't be checked.
  return ok(null);
};

/** Interrupts a pass that asks for more rounds of reading than it has, until it ends. */
const watchRounds = (
  client: OpencodeClient,
  id: string,
  harness: PassHarness,
  pollMs: number,
): { readonly usedUp: () => boolean; readonly stop: () => void } => {
  let usedUp = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = async () => {
    const messages = await messagesOf(client, id);
    if (stopped) return;
    const turn = messages.ok ? readTurn(messages.value, harness) : null;
    if (turn !== null && turn.rounds > MAX_READ_ROUNDS) {
      usedUp = true;
      await client.request("POST", `/api/session/${id}/interrupt`, { body: {} });
      return;
    }
    timer = setTimeout(look, pollMs);
  };
  timer = setTimeout(look, pollMs);
  return {
    usedUp: () => usedUp,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
};

export interface OpencodeCallOptions {
  readonly timeoutMs?: number;
  readonly reading?: { readonly harness: PassHarness; readonly pollMs?: number } | null;
  readonly onToolCall?: (call: ToolCall) => void;
  /** Called once the call ends, when its prompt was sent. */
  readonly onTranscript?: (transcript: Transcript) => void;
  /** opencode's, for the transcript, when known. */
  readonly version?: string | null;
  /** The answer is the reply's text, not a JSON object in it. */
  readonly plain?: boolean;
}

/** What a session held, filled in as the call goes, for its transcript. */
interface Holding {
  sent: boolean;
  messages: unknown;
  readonly failures: OpencodeHttpError[];
}

/**
 * Runs one pass in a session of its own, deleted afterwards so it stays out of the reviewer's
 * opencode history. A session that did anything but answer, or with a harness read its files, has
 * its answer discarded: the permissions deny every tool, and this is the check that none ran.
 */
export const runOpencodeCall = async (
  client: OpencodeClient,
  request: OpencodeRequest,
  options: OpencodeCallOptions = {},
): Promise<Result<OpencodeAnswer, PassError>> => {
  const holding: Holding = { sent: false, messages: undefined, failures: [] };
  const result = await runSession(client, request, options, holding);
  if (holding.sent) {
    options.onTranscript?.(opencodeTranscript(options.version ?? null, request, holding));
  }
  return result;
};

const runSession = async (
  client: OpencodeClient,
  request: OpencodeRequest,
  options: OpencodeCallOptions,
  holding: Holding,
): Promise<Result<OpencodeAnswer, PassError>> => {
  const { reading = null, onToolCall } = options;
  const failedWith = (error: OpencodeHttpError) => {
    if (holding.sent) holding.failures.push(error);
    return err(fromHttpError(error));
  };
  const created = await client.request("POST", "/api/session", { body: request.session });
  if (!created.ok) return err(fromHttpError(created.error));
  const session = Created.safeParse(created.value);
  if (!session.success) {
    return err(fromHttpError({ kind: "status", status: 200, body: "no session ID in its answer" }));
  }
  const id = session.data.data.id;
  const harness = reading?.harness ?? null;
  try {
    for (const entry of request.entries) {
      const put = await client.request(
        "PUT",
        `/api/experimental/session/${id}/instructions/entries/${entry.key}`,
        { body: { value: entry.value } },
      );
      if (!put.ok) return failedWith(put.error);
    }
    holding.sent = true;
    const prompted = await client.request("POST", `/api/session/${id}/prompt`, {
      body: { text: request.prompt },
    });
    if (!prompted.ok) return failedWith(prompted.error);
    const watch =
      harness === null ? null : watchRounds(client, id, harness, reading?.pollMs ?? ROUNDS_POLL_MS);
    const waited = await client
      .request("POST", `/api/experimental/session/${id}/wait`, {
        body: {},
        timeoutMs: options.timeoutMs ?? PASS_TIMEOUT_MS,
      })
      .finally(() => watch?.stop());
    if (!waited.ok) {
      await client.request("POST", `/api/session/${id}/interrupt`, { body: {} });
      const failure = failedWith(waited.error);
      // What it held when it was stopped, for the transcript.
      const held = await messagesOf(client, id);
      if (held.ok) holding.messages = held.value;
      else holding.failures.push(held.error);
      return failure;
    }
    const messages = await messagesOf(client, id);
    if (!messages.ok) return failedWith(messages.error);
    holding.messages = messages.value;
    const turn = readTurn(messages.value, harness);
    if (turn === null) {
      return err(invalidOutput("opencode returned the session's messages in an unknown shape"));
    }
    for (const used of turn.calls) onToolCall?.(used);
    const failed = (error: ModelError) =>
      err(turn.reads.length === 0 ? error : { ...error, reads: turn.reads });
    if (turn.tools.length > 0) {
      const used = usedTool(turn.tools);
      return failed(harness === null ? used : readerFailed(used.message));
    }
    if (watch?.usedUp()) return failed(roundsUsedUp());
    const failure = fromTurn(turn);
    if (failure !== null) {
      return failed((harness === null ? null : readingFailure(turn, failure)) ?? failure);
    }
    if (turn.text === null || (options.plain === true && turn.text.trim() === "")) {
      return failed(invalidOutput("the model ended the turn without an answer"));
    }
    const answer = options.plain === true ? turn.text.trim() : answerJson(turn.text);
    if (answer === undefined) return failed(invalidOutput("the answer isn't one JSON object"));
    return ok({ answer, tokens: turn.tokens, costUsd: turn.costUsd, reads: turn.reads });
  } finally {
    await client.request("DELETE", `/api/session/${id}`);
  }
};

export interface OpencodeAnalysisModelOptions {
  readonly client: OpencodeClient;
  readonly providerID: string;
  readonly model: string;
  /** From opencode's model list. */
  readonly variants?: readonly string[];
  readonly contextTokens?: number | null;
  /** Whether opencode prices the model; without, its cost is unknown, not zero. */
  readonly priced: boolean;
  /** Default: each pass's own. One for every pass, only to measure it. */
  readonly effort?: Effort;
  readonly timeoutMs?: number;
  /** Default: every 2 seconds. */
  readonly roundsPollMs?: number;
  /** opencode's version, for the transcripts, when known. */
  readonly version?: string | null;
  readonly logger: Logger;
}

/** Shared by the passes and the questions after them, so both run in a harness's one directory. */
const HARNESS_DIRECTORIES = createHarnessDirectories();

/** Calls with the run's harness in its directory, or without one when there's nothing to read. */
const harnessCaller = (directories = HARNESS_DIRECTORIES) => {
  return async (
    harness: InputHarness | null,
    call: (harness: PassHarness | null) => Promise<Result<OpencodeAnswer, PassError>>,
  ): Promise<Result<OpencodeAnswer, PassError>> => {
    if (harness === null) return call(null);
    let written = false;
    try {
      return await directories.use(harness, (directory) => {
        written = true;
        return call({ directory, files: new Set(harness.contents.keys()) });
      });
    } catch (error) {
      if (written) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      return err(readerFailed(`The harness's files couldn't be written: ${reason}`));
    }
  };
};

/**
 * The passes through the reviewer's opencode, a session each on one server. opencode answers
 * only once the session is idle, so `onAnswering` is never called: the other passes wait for the
 * intent's end, as on Codex.
 */
export const createOpencodeAnalysisModel = (
  options: OpencodeAnalysisModelOptions,
): AnalysisModel => {
  const { client, logger, providerID, model, effort } = options;
  const maxInputTokens = (options.contextTokens ?? DEFAULT_CONTEXT_TOKENS) - ANSWER_ROOM_TOKENS;
  const ref = { providerID, id: model };
  const callInDirectory = harnessCaller();

  return createPassModel({
    version: opencodeVersion(providerID, model, effort),
    readsHarness: true,

    async checkSize(input, sizeOptions) {
      const inputTokens =
        estimateTokens(
          prEntry(renderInput(input)) + passText("intent", passMessage("intent", undefined, input)),
        ) + (sizeOptions?.codeSearch === true ? Math.ceil(SEARCH_ROOM_BYTES / BYTES_PER_TOKEN) : 0);
      logger.debug("Estimated the input", { inputTokens, maxInputTokens });
      return inputTokens > maxInputTokens
        ? err(tooLarge(inputTokens, maxInputTokens))
        : ok({ inputTokens });
    },

    async runPass(pass, given, passOptions) {
      const input = passOptions?.withoutReader === true ? { ...given, harness: null } : given;
      const passEffort = effort ?? callEffort(passOptions);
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
      const searches: Searched[] = [];
      const transcripts: Transcript[] = [];
      let asked = 0;
      const ended = () => {
        const joined = joinTranscripts(transcripts);
        if (joined !== null) passOptions?.onTranscript?.(joined);
      };
      const callWith = (harness: PassHarness | null) =>
        runOpencodeCall(
          client,
          opencodeRequest(
            pass,
            renderInput(input),
            withSearches(
              task,
              [...earlier, ...searches],
              earlier.length > 0 ? MAX_SEARCH_ASKS : asked,
            ),
            ref,
            {
              ...(options.variants === undefined ? {} : { variants: options.variants }),
              ...(passEffort === undefined ? {} : { effort: passEffort }),
              harness,
              history: givesHistory(input),
              search: asks,
            },
          ),
          {
            timeoutMs: options.timeoutMs,
            reading:
              harness === null
                ? null
                : {
                    harness,
                    ...(options.roundsPollMs === undefined ? {} : { pollMs: options.roundsPollMs }),
                  },
            onToolCall: toolCallLogger(logger, { transport: "opencode", pass }),
            onTranscript: (transcript) => transcripts.push(transcript),
            version: options.version,
          },
        );
      logger.debug("Model pass started", {
        pass,
        transport: "opencode",
        attempt: passOptions?.feedback ? "retry" : "first",
      });

      // A round after an ask is a new session on the same agent and entries, which reads the PR
      // from the cache as a later pass does, its prompt the task, the hits and their line.
      const rounds: OpencodeAnswer[] = [];
      const reads: HarnessRead[] = [];
      const failed = (error: PassError): Result<never, PassError> => {
        ended();
        logger.warn("Model pass failed", { pass, kind: error.kind, message: error.message });
        const all = [...reads, ...(error.reads ?? [])];
        return err({
          ...error,
          ...(all.length > 0 ? { reads: all } : {}),
          ...(searches.length > 0 ? { searches } : {}),
        });
      };
      for (;;) {
        const called = await callInDirectory(input.harness, callWith);
        if (!called.ok) return failed(called.error);
        rounds.push(called.value);
        reads.push(...called.value.reads);
        const queries = asks ? searchAsked(called.value.answer) : null;
        if (queries === null) break;
        const ran = await runAsk(queries, passOptions, asked);
        if (!ran.ok) return failed(ran.error);
        asked += 1;
        searches.push(...ran.value);
        logger.info("Model pass asked to search", { pass, ask: asked, queries: queries.length });
      }
      const last = rounds.at(-1);
      if (last === undefined) return failed(invalidOutput("opencode didn't run"));
      ended();
      const sum = (count: (round: OpencodeAnswer) => number) =>
        rounds.reduce((total, round) => total + count(round), 0);
      const usage: ModelUsage = {
        pass,
        inputTokens: sum((round) => round.tokens.inputTokens),
        cacheReadTokens: sum((round) => round.tokens.cacheReadTokens),
        cacheWriteTokens: sum((round) => round.tokens.cacheWriteTokens),
        outputTokens: sum((round) => round.tokens.outputTokens),
        costUsd: options.priced ? sum((round) => round.costUsd) : null,
        billing: "api",
      };
      logger.info("Model pass finished", {
        ...usage,
        transport: "opencode",
        providerID,
        model,
        ...(rounds.length > 1 ? { rounds: rounds.length } : {}),
      });
      return ok({
        answer: last.answer,
        usage,
        ...(reads.length > 0 ? { reads } : {}),
        ...(searches.length > 0 ? { searches } : {}),
      });
    },
  });
};

/**
 * Questions about a point through opencode: a new session on the passes' agent with the run's
 * entries and, on a run that read, its reader's directory and permissions, as the passes' sessions
 * have them, so it reads the PR from the cache they wrote. Answered in text, deleted once read.
 */
export const createOpencodeClarifier = (
  options: Omit<OpencodeAnalysisModelOptions, "contextTokens" | "effort">,
): Clarifier => {
  const { client, logger, providerID, model } = options;
  const ref = { providerID, id: model };
  const callInDirectory = harnessCaller();
  return {
    async clarify(given, shape, point, earlier, question, callOptions) {
      const input = shape.reads ? given : { ...given, harness: null };
      const callWith = (harness: PassHarness | null) =>
        runOpencodeCall(
          client,
          opencodeRequest(
            "clarification",
            renderInput(input),
            clarificationMessage(point, earlier, question, "text"),
            ref,
            {
              ...(options.variants === undefined ? {} : { variants: options.variants }),
              harness,
              history: givesHistory(input),
            },
          ),
          {
            timeoutMs: options.timeoutMs,
            reading:
              harness === null
                ? null
                : {
                    harness,
                    ...(options.roundsPollMs === undefined ? {} : { pollMs: options.roundsPollMs }),
                  },
            onToolCall: toolCallLogger(logger, { transport: "opencode", pass: "clarification" }),
            onTranscript: callOptions?.onTranscript,
            version: options.version,
            plain: true,
          },
        );
      const called = await callInDirectory(input.harness, callWith);
      if (!called.ok) {
        logger.warn("A question about a point failed", {
          kind: called.error.kind,
          message: called.error.message,
        });
        return err(called.error);
      }
      const { reads } = called.value;
      return ok({
        answer: String(called.value.answer),
        usage: {
          ...called.value.tokens,
          costUsd: options.priced ? called.value.costUsd : null,
          billing: "api",
        },
        ...(reads.length > 0 ? { reads } : {}),
      });
    },
  };
};
