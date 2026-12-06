import { z } from "zod";
import type { ModelLogEntry } from "../../../domain/review/index.ts";
import { describeRefusal } from "../shared/refusal.ts";
import {
  AssistantError,
  cut,
  FoundNothing,
  json,
  refusedAnswer,
  ToolResult,
  ToolResults,
  ToolUse,
  Turn,
  TurnEnd,
  textOf,
  tokensOf,
  turnStarts,
} from "./claude-code-output.ts";
import { FileResult, pathOf, place } from "./claude-code-reads.ts";
import { STRUCTURED_OUTPUT_TOOL } from "./claude-code-request.ts";

const Block = z.object({
  type: z.literal("stream_event"),
  event: z.object({ type: z.enum(["content_block_start", "content_block_stop"]) }),
});
const Message = z.object({
  type: z.literal("stream_event"),
  event: z.object({ type: z.enum(["message_start", "message_stop"]) }),
});
const ThinkingBlock = z.object({ type: z.enum(["thinking", "redacted_thinking"]) });
const TextBlock = z.object({ type: z.literal("text"), text: z.string() });
const SearchInput = z.object({ pattern: z.string().optional() });

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Request = Mutable<Extract<ModelLogEntry, { kind: "request" }>>;
type Tool = Mutable<Extract<ModelLogEntry, { kind: "tool" }>>;
type Written = Mutable<Exclude<ModelLogEntry, { kind: "request" }>>;

const toolOf = (name: string): Tool["tool"] =>
  name === STRUCTURED_OUTPUT_TOOL
    ? "answer"
    : name === "Read"
      ? "read"
      : name === "Grep"
        ? "search"
        : "other";

/** A tool call as the model wrote it, before its result: what it named, in the directory. */
const called = (use: z.infer<typeof ToolUse>, cwd: string, at: number): Tool => {
  const tool = toolOf(use.name);
  const named = tool === "read" || tool === "search" ? pathOf(use) : null;
  return {
    kind: "tool",
    at,
    ms: 0,
    tool,
    target: tool === "other" ? use.name : named === null ? null : place(cwd, named).path,
    pattern: tool === "search" ? cut(SearchInput.safeParse(use.input).data?.pattern ?? "") : null,
    fromLine: null,
    toLine: null,
    answeredAt: null,
    outcome: null,
    reason: null,
  };
};

/**
 * A call's log from its session's lines and their times: each request to the model, from its
 * reply's start to its end, with its tokens, and in it each thought, text and tool call, timed
 * from the start of its block to its end, with what the tool gave back and when. Without times,
 * every entry is at 0; without partial events, a block takes no time and a request has no tokens.
 */
export const parseLog = (
  lines: readonly string[],
  times: readonly number[] | undefined,
  cwd: string,
): ModelLogEntry[] => {
  const log: (Request | Written)[] = [];
  const tools = new Map<string, Tool>();
  const tracker = turnStarts();
  let request: Request | null = null;
  // Each mark is when its event came: the reply's start, and the block being written.
  let replyAt: number | null = null;
  let blockAt: number | null = null;
  let block: Written | null = null;
  for (const [index, line] of lines.entries()) {
    if (line.includes('"content_block_delta"')) continue;
    const at = times?.[index] ?? 0;
    const event = json(line);
    const message = Message.safeParse(event);
    if (message.success) {
      if (message.data.event.type === "message_start") replyAt = at;
      else if (request !== null) request.endedAt = at;
      continue;
    }
    const end = TurnEnd.safeParse(event);
    if (end.success) {
      if (request !== null) {
        request.tokens = tokensOf(end.data.event.usage);
        request.endedAt = at;
      }
      continue;
    }
    const edge = Block.safeParse(event);
    if (edge.success) {
      if (edge.data.event.type === "content_block_start") blockAt = at;
      else if (block !== null) {
        block.ms = Math.max(0, at - block.at);
        block = null;
        blockAt = null;
      }
      continue;
    }
    const turn = Turn.safeParse(event);
    if (turn.success && !AssistantError.safeParse(event).success) {
      if (tracker.starts(turn.data.message) || request === null) {
        request = { kind: "request", at: replyAt ?? at, endedAt: at, tokens: null };
        log.push(request);
        replyAt = null;
      }
      request.endedAt = Math.max(request.endedAt, at);
      const from = blockAt ?? at;
      for (const content of turn.data.message.content) {
        const use = ToolUse.safeParse(content);
        const text = TextBlock.safeParse(content);
        const entry: Written | null = use.success
          ? called(use.data, cwd, from)
          : text.success
            ? { kind: "wrote", at: from, ms: 0, text: cut(text.data.text) }
            : ThinkingBlock.safeParse(content).success
              ? { kind: "thought", at: from, ms: 0 }
              : null;
        if (entry === null) continue;
        log.push(entry);
        if (entry.kind === "tool" && use.success) tools.set(use.data.id, entry);
        if (blockAt !== null) block = entry;
      }
      continue;
    }
    const results = ToolResults.safeParse(event);
    if (!results.success) continue;
    tracker.answered();
    for (const content of results.data.message.content) {
      const result = ToolResult.safeParse(content);
      const tool = result.success ? tools.get(result.data.tool_use_id) : undefined;
      if (!result.success || tool === undefined) continue;
      tool.answeredAt = at;
      if (result.data.is_error === true) {
        const said = textOf(result.data.content);
        tool.outcome = "refused";
        tool.reason = tool.tool === "answer" ? refusedAnswer(said) : describeRefusal(said);
        continue;
      }
      const given = results.data.tool_use_result;
      tool.outcome =
        tool.tool === "search" && FoundNothing.safeParse(given).success ? "nothing" : "done";
      const file = tool.tool === "read" ? FileResult.safeParse(given) : null;
      if (file?.success === true) {
        const { startLine, numLines, totalLines } = file.data.file;
        if (startLine !== 1 || numLines < totalLines) {
          tool.fromLine = startLine;
          tool.toLine = Math.max(startLine, startLine + numLines - 1);
        }
      }
    }
  }
  return log;
};
