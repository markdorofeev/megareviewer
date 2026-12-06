import type { PassError } from "../../../application/ports/index.ts";
import type {
  HarnessRead,
  ModelError,
  ModelSession,
  Transcript,
} from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import { readerFailed, readTooMuch, roundsUsedUp } from "../shared/errors.ts";
import type { ToolCall } from "../shared/tool-calls.ts";
import { fromClaudeCodeRun, lockdownProblem, notLockedDown } from "./claude-code-errors.ts";
import { parseLog } from "./claude-code-log.ts";
import {
  type ClaudeCodeResult,
  parseClaudeCodeStream,
  parseInit,
  parseSession,
  type TakenAnswer,
  watchAnswer,
  watchRefusals,
} from "./claude-code-output.ts";
import { parseReads, readOutside, toolCallsIn } from "./claude-code-reads.ts";
import {
  claudeCodeOutputLimit,
  READ_TOOLS,
  type StructuredCall,
  structuredCallRequest,
} from "./claude-code-request.ts";
import { claudeCodeTranscript } from "./claude-code-transcript.ts";
import { costUsd, HIGHEST_PRICE, PRICES } from "./pricing.ts";
import type { ClaudeRun, RunClaude } from "./run-claude.ts";

const ASSISTANT_EVENT = /^\{"type":"assistant"/;
/** The model's response has started: the prompt is read, and so in the cache. */
const RESPONSE_STARTED = /^\{"type":"stream_event","event":\{"type":"message_start"/;

export interface StructuredAnswer {
  /** Validated by Claude Code against the schema; still untrusted. */
  readonly answer: unknown;
  readonly result: ClaudeCodeResult;
  /** Claude Code's version, from the session's first event. */
  readonly version: string | null;
  /** The model the session was started on and every model that answered in it. */
  readonly models: readonly string[];
  /** What it read of the harness; none without the read tool. */
  readonly reads: readonly HarnessRead[];
  /** Its turns, the answers Claude Code refused and the searches that found nothing. */
  readonly session: ModelSession;
}

/** A failure that's the reading's, which the pass can be run again without. */
const readingFailure = (
  failure: ModelError,
  subtype: string | null,
  reads: readonly HarnessRead[],
): ModelError | null => {
  if (failure.kind === "invalid-output" && subtype === "error_max_turns") {
    return roundsUsedUp();
  }
  if (failure.kind === "too-large" && reads.length > 0) {
    return readTooMuch();
  }
  return null;
};

/** The result of a session stopped for an answer it refused: its turns' usage, each priced alone. */
const takenResult = (model: string, { answer, turns }: TakenAnswer): ClaudeCodeResult => {
  const price = PRICES[model] ?? HIGHEST_PRICE;
  const sum = (count: (turn: TakenAnswer["turns"][number]) => number) =>
    turns.reduce((total, turn) => total + count(turn), 0);
  return {
    subtype: "stopped-on-refusal",
    isError: false,
    text: "",
    structuredOutput: answer,
    stopReason: null,
    apiErrorStatus: null,
    costUsd: sum((turn) => costUsd(price, turn)),
    inputTokens: sum((turn) => turn.inputTokens),
    cacheReadTokens: sum((turn) => turn.cacheReadTokens),
    cacheWriteTokens: sum((turn) => turn.cacheWriteTokens),
    outputTokens: sum((turn) => turn.outputTokens),
  };
};

/**
 * Runs one structured call through Claude Code. Its session is checked on its first event, before
 * the model answers: anything but the StructuredOutput tool, an MCP server, or on a plan an API
 * key in use stops it, so PR text never reaches anything that runs. A call with something to read
 * has Claude Code's reader too, and is stopped on a read outside its directory. `onAnswering` is
 * called when the model's response starts, its first `message_start`, once it has read the prompt
 * and so cached it; on a stream without partial events, at its first message. `onToolCall` is
 * called on each tool it calls, as the call arrives, before it's checked.
 * An answer Claude Code refuses that `takes` accepts stops the session once its turn's usage is
 * on the stream, and is the answer: megareviewer's checks decide, not Claude Code's validator.
 * `onTranscript` is told the whole conversation once the process has run, answered or not.
 */
export const runStructuredCall = async (
  run: RunClaude,
  call: StructuredCall & {
    readonly onPlan: boolean;
    readonly onAnswering?: () => void;
    readonly onToolCall?: (call: ToolCall) => void;
    /** Told the answer so far as it's written: see `PassOptions.onPartial`. */
    readonly onPartial?: (text: string) => void;
    readonly takes?: (answer: unknown) => boolean;
    readonly onTranscript?: (transcript: Transcript) => void;
  },
): Promise<Result<StructuredAnswer, PassError>> => {
  const request = structuredCallRequest(call);
  const { env } = request;
  const readable = call.readable ?? null;
  let cwd = "";
  let lockdown: string | null = null;
  let outside: string | null = null;
  let checked = false;
  let answering = false;
  const refusals = call.takes === undefined ? null : watchRefusals(call.takes);
  const answer = call.onPartial === undefined ? null : watchAnswer(call.onPartial);
  // Set from the stream's callback, so a holder: TypeScript would narrow a `let` to null.
  const stop: { taken: TakenAnswer | null } = { taken: null };
  const starting = run(request.args, {
    stdin: request.stdin,
    files: request.files,
    ...(request.workDir === undefined ? {} : { workDir: request.workDir }),
    ...(env === undefined ? {} : { env: () => env }),
    onStart(dir) {
      cwd = dir;
    },
    onLine(line) {
      if (checked) {
        answer?.(line);
        if (refusals?.see(line) === true) {
          stop.taken = refusals.taken();
          return "stop";
        }
        const started = RESPONSE_STARTED.test(line);
        if (!started && !ASSISTANT_EVENT.test(line)) return "continue";
        if (!answering) {
          answering = true;
          call.onAnswering?.();
        }
        if (started) return "continue";
        for (const used of toolCallsIn(line)) call.onToolCall?.(used);
        outside = readable === null ? null : readOutside(line, cwd);
        return outside === null ? "continue" : "stop";
      }
      const init = parseInit(line);
      if (init === null) return "continue";
      checked = true;
      lockdown = lockdownProblem(init, call.onPlan, readable === null ? [] : READ_TOOLS);
      return lockdown === null ? "continue" : "stop";
    },
  });
  let ran: ClaudeRun;
  try {
    ran = await starting;
  } catch (error) {
    if (readable === null) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    return err(readerFailed(`The harness's files couldn't be written: ${reason}`));
  }
  const ended = (stopped: string | null = null): void => {
    if (ran.started) call.onTranscript?.(claudeCodeTranscript(call, request, ran, stopped));
  };

  const reads = readable === null ? [] : parseReads(ran.lines, cwd, new Set(readable.keys()));
  const session = { ...parseSession(ran.lines), log: parseLog(ran.lines, ran.times, cwd) };
  if (lockdown !== null) {
    ended(`its session wasn't locked down: ${lockdown}`);
    const problem = notLockedDown(lockdown);
    return err(readable === null ? problem : readerFailed(problem.message));
  }
  if (outside !== null) {
    ended(outside);
    return err({ ...readerFailed(`The pass was stopped: ${outside}.`), reads, session });
  }
  const stream = parseClaudeCodeStream(ran.lines);
  const { taken } = stop;
  if (taken !== null && stream.init !== null) {
    ended(
      "Claude Code refused an answer that megareviewer's own checks take, so that's the answer",
    );
    const started = stream.init.model === null ? [] : [stream.init.model];
    return ok({
      answer: taken.answer,
      result: takenResult(call.model, taken),
      version: stream.init.version,
      models: [...new Set([...started, ...stream.models])],
      reads,
      session: { ...session, stopped: true },
    });
  }
  const failure = fromClaudeCodeRun(ran, stream, claudeCodeOutputLimit(call.model));
  ended();
  if (failure !== null) {
    if (readable === null) return err({ ...failure, session });
    const reading = readingFailure(failure, stream.result?.subtype ?? null, reads);
    return err({ ...(reading ?? failure), reads, session });
  }
  // A run with an answer but no init event was never checked for tools.
  if (stream.init === null || stream.result === null) {
    return err(notLockedDown("it reported no session"));
  }
  const started = stream.init.model === null ? [] : [stream.init.model];
  return ok({
    answer: stream.result.structuredOutput,
    result: stream.result,
    version: stream.init.version,
    models: [...new Set([...started, ...stream.models])],
    reads,
    session,
  });
};
