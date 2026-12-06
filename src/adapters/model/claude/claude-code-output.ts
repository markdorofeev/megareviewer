import { z } from "zod";
import type { EmptySearch, ModelSession } from "../../../domain/review/index.ts";
import { STRUCTURED_OUTPUT_TOOL } from "./claude-code-request.ts";
import type { TokenCounts } from "./pricing.ts";
import { describeRefusedAnswer } from "./refused-answer.ts";

const Init = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  tools: z.array(z.string()),
  mcp_servers: z.array(z.object({ name: z.string() }).loose()),
  apiKeySource: z.string().optional(),
  claude_code_version: z.string().optional(),
  model: z.string().optional(),
});

/** Any answer, for the model that gave it. */
const Assistant = z.object({
  type: z.literal("assistant"),
  message: z.object({ model: z.string() }),
});

const RateLimit = z.object({
  type: z.literal("rate_limit_event"),
  rate_limit_info: z.object({
    status: z.string(),
    resetsAt: z.number().optional(),
    rateLimitType: z.string().optional(),
  }),
});

/** An answer Claude Code made up for a failure, such as not being signed in. */
export const AssistantError = z.object({
  type: z.literal("assistant"),
  error: z.string(),
  message: z.object({
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  }),
});

const Count = z.number().int().nonnegative();

const Result = z.object({
  type: z.literal("result"),
  subtype: z.string().optional(),
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  stop_reason: z.string().nullable().optional(),
  api_error_status: z.number().nullable().optional(),
  total_cost_usd: z.number().nonnegative(),
  usage: z.object({
    input_tokens: Count,
    cache_read_input_tokens: Count.default(0),
    cache_creation_input_tokens: Count.default(0),
    output_tokens: Count,
  }),
});

export interface ClaudeCodeInit {
  readonly tools: readonly string[];
  readonly mcpServers: readonly string[];
  /** "none" when Claude Code runs on the account it's signed in to, not an API key. */
  readonly apiKeySource: string | null;
  readonly version: string | null;
  /** The model the session was started on. */
  readonly model: string | null;
}

export interface ClaudeCodeResult {
  /** "success", or why it ended without one, such as "error_max_turns". */
  readonly subtype: string | null;
  readonly isError: boolean;
  readonly text: string;
  /** The answer, validated by Claude Code against the schema; undefined when there's none. */
  readonly structuredOutput: unknown;
  readonly stopReason: string | null;
  readonly apiErrorStatus: number | null;
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly outputTokens: number;
}

export interface ClaudeCodeStream {
  readonly init: ClaudeCodeInit | null;
  readonly rateLimit: {
    readonly status: string;
    readonly resetsAt: number | null;
    readonly window: string | null;
  } | null;
  /** The last error Claude Code reported for an answer, and its text. */
  readonly error: { readonly code: string; readonly text: string } | null;
  readonly result: ClaudeCodeResult | null;
  /** Every model that answered, in order of first answer. */
  readonly models: readonly string[];
}

export const json = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

export const parseInit = (line: string): ClaudeCodeInit | null => {
  const init = Init.safeParse(json(line));
  return init.success
    ? {
        tools: init.data.tools,
        mcpServers: init.data.mcp_servers.map((server) => server.name),
        apiKeySource: init.data.apiKeySource ?? null,
        version: init.data.claude_code_version ?? null,
        model: init.data.model ?? null,
      }
    : null;
};

/** What a pass's `--output-format stream-json` lines say. Unknown events and fields are ignored. */
export const parseClaudeCodeStream = (lines: readonly string[]): ClaudeCodeStream => {
  let init: ClaudeCodeStream["init"] = null;
  let rateLimit: ClaudeCodeStream["rateLimit"] = null;
  let error: ClaudeCodeStream["error"] = null;
  let result: ClaudeCodeStream["result"] = null;
  const models = new Set<string>();

  for (const line of lines) {
    const event = json(line);
    const answered = Assistant.safeParse(event);
    if (answered.success) models.add(answered.data.message.model);
    const parsedInit = Init.safeParse(event);
    if (parsedInit.success) {
      init ??= parseInit(line);
      continue;
    }
    const limit = RateLimit.safeParse(event);
    if (limit.success) {
      const info = limit.data.rate_limit_info;
      rateLimit = {
        status: info.status,
        resetsAt: info.resetsAt ?? null,
        window: info.rateLimitType ?? null,
      };
      continue;
    }
    const failed = AssistantError.safeParse(event);
    if (failed.success) {
      const text = failed.data.message.content.flatMap((block) => block.text ?? []).join("");
      error = { code: failed.data.error, text };
      continue;
    }
    const done = Result.safeParse(event);
    if (done.success) {
      const { data } = done;
      result = {
        subtype: data.subtype ?? null,
        isError: data.is_error,
        text: data.result ?? "",
        structuredOutput: data.structured_output,
        stopReason: data.stop_reason ?? null,
        apiErrorStatus: data.api_error_status ?? null,
        costUsd: data.total_cost_usd,
        inputTokens: data.usage.input_tokens,
        cacheReadTokens: data.usage.cache_read_input_tokens,
        cacheWriteTokens: data.usage.cache_creation_input_tokens,
        outputTokens: data.usage.output_tokens,
      };
    }
  }
  return { init, rateLimit, error, result, models: [...models] };
};

/** One of a model message's events, which come one per content block. */
export const Turn = z.object({
  type: z.literal("assistant"),
  message: z.object({ id: z.string().optional(), content: z.array(z.unknown()) }),
});

/**
 * Tells a turn's start: an event of a message other than the last one's, by its ID. Claude Code
 * runs a tool as its block ends, so a tool's result can come between two blocks of one message.
 * A stream without IDs counts the model's events up to the tool results that answer them.
 */
export const turnStarts = () => {
  let inTurn = false;
  let id: string | undefined;
  return {
    starts(message: z.infer<typeof Turn>["message"]): boolean {
      const starts = message.id === undefined ? !inTurn : message.id !== id;
      inTurn = true;
      id = message.id;
      return starts;
    },
    answered(): void {
      inTurn = false;
    },
    get inTurn(): boolean {
      return inTurn;
    },
  };
};

export const ToolUse = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});

export const ToolResult = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
  content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }).loose())]),
});

export const ToolResults = z.object({
  type: z.literal("user"),
  message: z.object({ content: z.array(z.unknown()) }),
  tool_use_result: z.unknown().optional(),
});

const SearchInput = z.object({ pattern: z.string().optional(), path: z.string().optional() });

/** A Grep's result that found nothing, in either of its modes. */
export const FoundNothing = z.union([
  z.object({ mode: z.literal("files_with_matches"), numFiles: z.literal(0) }),
  z.object({ mode: z.literal("content"), content: z.literal("") }),
]);

/** What the record keeps of the model's or Claude Code's words. */
export const MAX_RECORDED = 300;

export const cut = (text: string): string =>
  text.length > MAX_RECORDED ? `${text.slice(0, MAX_RECORDED - 1)}…` : text;

export const textOf = (content: z.infer<typeof ToolResult>["content"]): string =>
  typeof content === "string" ? content : content.flatMap((block) => block.text ?? []).join("");

/** The end of a turn, with its final usage, which only a session with partial events has. */
export const TurnEnd = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("message_delta"),
    usage: z.object({
      input_tokens: Count,
      cache_read_input_tokens: Count.default(0),
      cache_creation_input_tokens: Count.default(0),
      output_tokens: Count,
    }),
  }),
});

export const PARTIAL = /^\{"type":"stream_event"/;
export const MESSAGE_STOP = /^\{"type":"stream_event","event":\{"type":"message_stop"/;

/** What `parseSession` says; the log is `parseLog`'s. */
export type SessionCounts = Omit<ModelSession, "log">;

/**
 * What a session did besides its answer: the model's turns, each answer Claude Code refused, and
 * each search that showed no lines, which the reads don't record.
 */
export const parseSession = (lines: readonly string[]): SessionCounts => {
  const tracker = turnStarts();
  let turns = 0;
  const uses = new Map<string, z.infer<typeof ToolUse>>();
  const refusals: string[] = [];
  const emptySearches: EmptySearch[] = [];
  for (const line of lines) {
    // Most of a session with partial events is deltas of its text.
    if (PARTIAL.test(line)) continue;
    const event = json(line);
    const turn = Turn.safeParse(event);
    if (turn.success && !AssistantError.safeParse(event).success) {
      if (tracker.starts(turn.data.message)) turns += 1;
      for (const block of turn.data.message.content) {
        const use = ToolUse.safeParse(block);
        if (use.success) uses.set(use.data.id, use.data);
      }
      continue;
    }
    const results = ToolResults.safeParse(event);
    if (!results.success) continue;
    tracker.answered();
    for (const block of results.data.message.content) {
      const result = ToolResult.safeParse(block);
      const use = result.success ? uses.get(result.data.tool_use_id) : undefined;
      if (!result.success || use === undefined) continue;
      if (use.name === STRUCTURED_OUTPUT_TOOL && result.data.is_error === true) {
        refusals.push(refusedAnswer(textOf(result.data.content)));
      }
      const search = SearchInput.safeParse(use.input);
      if (use.name === "Grep" && search.success) {
        if (FoundNothing.safeParse(results.data.tool_use_result).success) {
          emptySearches.push({
            pattern: cut(search.data.pattern ?? ""),
            path: cut(search.data.path ?? "."),
          });
        }
      }
    }
  }
  return { turns, refusals, emptySearches, stopped: false };
};

/** Why Claude Code refused an answer, in words. */
export const refusedAnswer = (said: string): string => describeRefusedAnswer(said) ?? cut(said);

export const tokensOf = (usage: z.infer<typeof TurnEnd>["event"]["usage"]): TokenCounts => ({
  inputTokens: usage.input_tokens,
  cacheReadTokens: usage.cache_read_input_tokens,
  cacheWriteTokens: usage.cache_creation_input_tokens,
  outputTokens: usage.output_tokens,
});

/** An answer Claude Code refused that megareviewer's own checks take, and what its turns used. */
export interface TakenAnswer {
  readonly answer: unknown;
  /** Each turn's final usage, the refused one's last. */
  readonly turns: readonly TokenCounts[];
}

/**
 * Watches a session's lines for an answer Claude Code refused and `takes` accepts, and says when
 * the session can stop: once the refused turn has ended and every turn so far has its final usage.
 * Without partial events no turn has one, so a session is never stopped and answers as it would.
 */
export const watchRefusals = (takes: (answer: unknown) => boolean) => {
  let turns = 0;
  const tracker = turnStarts();
  const ends: TokenCounts[] = [];
  const answers = new Map<string, unknown>();
  let taken: { readonly answer: unknown } | null = null;
  return {
    /** Whether the session can stop after this line. */
    see(line: string): boolean {
      // Most of a session with partial events is deltas of its text.
      if (PARTIAL.test(line) && !line.includes('"message_delta"')) return false;
      const event = json(line);
      const turn = Turn.safeParse(event);
      if (turn.success && !AssistantError.safeParse(event).success) {
        if (tracker.starts(turn.data.message)) turns += 1;
        for (const block of turn.data.message.content) {
          const use = ToolUse.safeParse(block);
          if (use.success && use.data.name === STRUCTURED_OUTPUT_TOOL) {
            answers.set(use.data.id, use.data.input);
          }
        }
        return false;
      }
      const results = ToolResults.safeParse(event);
      if (results.success) {
        tracker.answered();
        for (const block of results.data.message.content) {
          const result = ToolResult.safeParse(block);
          if (!result.success || result.data.is_error !== true || taken !== null) continue;
          const { tool_use_id: id } = result.data;
          if (answers.has(id) && takes(answers.get(id))) taken = { answer: answers.get(id) };
        }
      }
      const end = TurnEnd.safeParse(event);
      if (end.success) ends.push(tokensOf(end.data.event.usage));
      return taken !== null && turns > 0 && ends.length === turns && !tracker.inTurn;
    },
    /** The answer the session was stopped for, once `see` has said it can stop. */
    taken(): TakenAnswer | null {
      return taken === null ? null : { answer: taken.answer, turns: ends };
    },
  };
};

const AnswerStart = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("content_block_start"),
    index: z.number(),
    content_block: z.object({ type: z.literal("tool_use"), name: z.string() }),
  }),
});

const AnswerDelta = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("content_block_delta"),
    index: z.number(),
    delta: z.object({ type: z.literal("input_json_delta"), partial_json: z.string() }),
  }),
});

/**
 * Follows the StructuredOutput call's input as partial events deliver it, telling `onPartial` the
 * answer so far each time it grows. A new call, after one Claude Code refused, starts again from
 * nothing. Claude Code streams it as it's written only with fine-grained tool streaming on; without
 * it, the chunks come in a burst once the answer is whole.
 */
export const watchAnswer = (onPartial: (text: string) => void) => {
  let index: number | null = null;
  let text = "";
  return (line: string): void => {
    if (!PARTIAL.test(line)) return;
    if (line.includes('"content_block_start"')) {
      const start = AnswerStart.safeParse(json(line));
      if (!start.success || start.data.event.content_block.name !== STRUCTURED_OUTPUT_TOOL) return;
      index = start.data.event.index;
      text = "";
      onPartial(text);
      return;
    }
    if (index === null || !line.includes('"input_json_delta"')) return;
    const delta = AnswerDelta.safeParse(json(line));
    if (!delta.success || delta.data.event.index !== index) return;
    const added = delta.data.event.delta.partial_json;
    if (added === "") return;
    text += added;
    onPartial(text);
  };
};
