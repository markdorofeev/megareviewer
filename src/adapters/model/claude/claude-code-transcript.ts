import { z } from "zod";
import type { Transcript, TranscriptEntry } from "../../../domain/review/index.ts";
import { parseInit } from "./claude-code-output.ts";
import {
  type ClaudeCodeRequest,
  STRUCTURED_OUTPUT_TOOL,
  type StructuredCall,
} from "./claude-code-request.ts";
import { describeRefusedAnswer } from "./refused-answer.ts";
import type { ClaudeRun } from "./run-claude.ts";

const transport = (label: string, text: string): TranscriptEntry => ({
  kind: "transport",
  label,
  text,
});

const json = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

const Event = z.object({ type: z.string(), subtype: z.string().optional() }).loose();

const Message = z.object({
  message: z.object({ content: z.union([z.string(), z.array(z.unknown())]) }).loose(),
});

const AssistantError = z.object({ error: z.string() });

const Thinking = z.object({ type: z.literal("thinking"), thinking: z.string() });
const Text = z.object({ type: z.literal("text"), text: z.string() });
const ToolUse = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});
const ToolResult = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
  content: z.union([z.string(), z.array(z.unknown())]).optional(),
});

const RateLimit = z.object({ rate_limit_info: z.unknown() });

const Result = z.object({
  subtype: z.string().optional(),
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  stop_reason: z.string().nullable().optional(),
  api_error_status: z.number().nullable().optional(),
  total_cost_usd: z.number().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
});

const PARTIAL = /^\{"type":"stream_event"/;

/** Progress Claude Code reports while a turn runs; the assistant messages carry what it comes to. */
const PROGRESS = new Set(["status", "thinking_tokens"]);

/** A tool result's content, its text blocks as text and anything else as its JSON. */
const contentText = (content: z.infer<typeof ToolResult>["content"]): string => {
  if (content === undefined) return "";
  if (typeof content === "string") return content;
  return content
    .map((block) => {
      const text = Text.safeParse(block);
      return text.success ? text.data.text : JSON.stringify(block);
    })
    .join("\n");
};

const sessionText = (line: string): string | null => {
  const init = parseInit(line);
  if (init === null) return null;
  return [
    `Model: ${init.model ?? "not said"}`,
    `Tools: ${init.tools.join(", ") || "none"}`,
    `MCP servers: ${init.mcpServers.join(", ") || "none"}`,
    `API key: ${init.apiKeySource ?? "not said"}`,
  ].join("\n");
};

const resultText = (result: z.infer<typeof Result>): string => {
  const usage = result.usage;
  return [
    `Subtype: ${result.subtype ?? "none"}`,
    `Error: ${result.is_error ? "yes" : "no"}`,
    `Stop reason: ${result.stop_reason ?? "none"}`,
    ...(result.api_error_status == null ? [] : [`API error status: ${result.api_error_status}`]),
    ...(usage === undefined
      ? []
      : [
          `Tokens: ${usage.input_tokens ?? 0} in, ${usage.cache_read_input_tokens ?? 0} read from cache, ` +
            `${usage.cache_creation_input_tokens ?? 0} written to cache, ${usage.output_tokens ?? 0} out`,
        ]),
    ...(result.total_cost_usd === undefined ? [] : [`Cost: $${result.total_cost_usd}`]),
    // On success it's the answer again, which the StructuredOutput call already shows.
    ...(result.is_error || result.structured_output === undefined
      ? [`Result: ${result.result ?? ""}`]
      : []),
  ].join("\n");
};

/**
 * A `--output-format stream-json` session's lines as transcript entries, in order. Partial events
 * and progress are left out, since the whole messages that follow them hold the same; any line
 * not known here is kept whole.
 */
export const streamEntries = (lines: readonly string[]): TranscriptEntry[] => {
  const tools = new Map<string, string>();
  const entries: TranscriptEntry[] = [];
  const unknown = (line: string) => entries.push(transport("Event", line));

  const assistant = (line: string, event: unknown) => {
    const failed = AssistantError.safeParse(event);
    const message = Message.safeParse(event);
    if (!message.success) return unknown(line);
    const { content } = message.data.message;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
    if (failed.success) {
      const said = blocks.flatMap((block) => Text.safeParse(block).data?.text ?? []).join("\n");
      entries.push(transport("Error", `${failed.data.error}: ${said}`));
      return;
    }
    for (const block of blocks) {
      const thinking = Thinking.safeParse(block);
      const text = Text.safeParse(block);
      const use = ToolUse.safeParse(block);
      if (thinking.success) {
        entries.push(
          thinking.data.thinking === ""
            ? transport("Thinking", "The model thought, and Claude Code didn't say what.")
            : { kind: "thinking", text: thinking.data.thinking },
        );
      } else if (text.success) {
        entries.push({ kind: "text", text: text.data.text });
      } else if (use.success) {
        tools.set(use.data.id, use.data.name);
        entries.push({
          kind: "tool-call",
          tool: use.data.name,
          input: JSON.stringify(use.data.input ?? null),
        });
      } else {
        entries.push(transport("Event", JSON.stringify(block)));
      }
    }
  };

  const user = (line: string, event: unknown) => {
    const message = Message.safeParse(event);
    if (!message.success) return unknown(line);
    const { content } = message.data.message;
    if (typeof content === "string") {
      entries.push(transport("Said to the model", content));
      return;
    }
    for (const block of content) {
      const result = ToolResult.safeParse(block);
      const text = Text.safeParse(block);
      if (result.success) {
        const tool = tools.get(result.data.tool_use_id) ?? result.data.tool_use_id;
        const said = contentText(result.data.content);
        const refused = result.data.is_error === true;
        entries.push({ kind: "tool-result", tool, text: said, refused });
        const why = refused && tool === STRUCTURED_OUTPUT_TOOL ? describeRefusedAnswer(said) : null;
        if (why !== null) entries.push(transport("Refused the answer", why));
      } else if (text.success) {
        entries.push(transport("Said to the model", text.data.text));
      } else {
        entries.push(transport("Event", JSON.stringify(block)));
      }
    }
  };

  for (const line of lines) {
    if (PARTIAL.test(line)) continue;
    const event = json(line);
    const parsed = Event.safeParse(event);
    if (!parsed.success) {
      entries.push(transport(event === undefined ? "Output" : "Event", line));
      continue;
    }
    const { type, subtype } = parsed.data;
    if (type === "stream_event") continue;
    if (type === "system" && subtype !== undefined && PROGRESS.has(subtype)) continue;
    if (type === "system" && subtype === "init") {
      const session = sessionText(line);
      if (session === null) unknown(line);
      else entries.push(transport("Session", session));
      continue;
    }
    if (type === "assistant") {
      assistant(line, event);
      continue;
    }
    if (type === "user") {
      user(line, event);
      continue;
    }
    if (type === "rate_limit_event") {
      const limit = RateLimit.safeParse(event);
      entries.push(
        transport("Rate limit", limit.success ? JSON.stringify(limit.data.rate_limit_info) : line),
      );
      continue;
    }
    if (type === "result") {
      const result = Result.safeParse(event);
      if (result.success) entries.push(transport("Result", resultText(result.data)));
      else unknown(line);
      continue;
    }
    unknown(line);
  }
  return entries;
};

/** An argument as a shell would need it written. */
const shellWord = (arg: string): string =>
  /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;

/** What megareviewer sent: the system prompt's file, stdin, the schema and the command. */
const requestEntries = (call: StructuredCall, request: ClaudeCodeRequest): TranscriptEntry[] => {
  const schemaAt = request.args.indexOf("--json-schema") + 1;
  const command = request.args.map((arg, at) =>
    at === schemaAt && schemaAt > 0 ? "<the answer schema>" : shellWord(arg),
  );
  const readable = call.readable ?? null;
  return [
    { kind: "system", text: call.systemPrompt },
    { kind: "user", text: request.stdin },
    transport("Answer schema", JSON.stringify(call.schema, null, 2)),
    transport(
      "Request",
      [
        `Model: ${call.model}`,
        `Effort: ${call.effort}`,
        `Command: claude ${command.join(" ")}`,
      ].join("\n"),
    ),
    ...(request.env === undefined
      ? []
      : [
          transport(
            "Environment",
            Object.entries(request.env)
              .map(([name, value]) => `${name}=${value}`)
              .join("\n"),
          ),
        ]),
    ...(readable === null ? [] : [transport("Readable files", [...readable.keys()].join("\n"))]),
  ];
};

const KILLED: Readonly<Record<NonNullable<ClaudeRun["killed"]>, string>> = {
  rejected: "megareviewer stopped it.",
  timeout: "megareviewer stopped it: it ran past the time limit.",
  closed: "megareviewer stopped it: the server was closing.",
};

/**
 * A `claude -p` call's whole conversation: what was sent, the session's stream, and how the
 * process ended. `stopped` is why megareviewer stopped the session, when it did.
 */
export const claudeCodeTranscript = (
  call: StructuredCall,
  request: ClaudeCodeRequest,
  ran: ClaudeRun,
  stopped: string | null,
): Transcript => {
  const init = ran.lines.find((line) => parseInit(line) !== null);
  const version = init === undefined ? null : (parseInit(init)?.version ?? null);
  const ended: TranscriptEntry[] = [
    ...(stopped === null
      ? ran.killed === null
        ? []
        : [transport("Stopped", KILLED[ran.killed])]
      : [transport("Stopped", `megareviewer stopped it: ${stopped}.`)]),
    ...(ran.code === null || ran.code === 0 ? [] : [transport("Exit code", String(ran.code))]),
    ...(ran.stderr.trim() === "" ? [] : [transport("Standard error", ran.stderr)]),
  ];
  return {
    transport: version === null ? "Claude Code" : `Claude Code ${version}`,
    entries: [...requestEntries(call, request), ...streamEntries(ran.lines), ...ended],
  };
};
