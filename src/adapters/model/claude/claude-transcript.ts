import type Anthropic from "@anthropic-ai/sdk";
import type { Transcript, TranscriptEntry } from "../../../domain/review/index.ts";
import type { Message } from "./message.ts";

export const API_TRANSPORT = "Anthropic API";

type Request = Omit<Anthropic.Beta.Messages.MessageCreateParamsStreaming, "stream">;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

const json = (value: unknown): string => JSON.stringify(value, null, 2);

const resultText = (content: ToolResult["content"]): string =>
  typeof content === "string" || content === undefined
    ? (content ?? "")
    : content.map((block) => (block.type === "text" ? block.text : json(block))).join("\n");

/** One block of a message, as what its role says: a text is the reviewer's, the model's or the system's. */
const blockEntry = (
  block: BlockParam,
  role: MessageParam["role"],
  toolNames: Map<string, string>,
): TranscriptEntry => {
  switch (block.type) {
    case "text":
      return { kind: role === "assistant" ? "text" : role, text: block.text };
    case "thinking":
      return { kind: "thinking", text: block.thinking };
    case "tool_use":
      toolNames.set(block.id, block.name);
      return { kind: "tool-call", tool: block.name, input: JSON.stringify(block.input) };
    case "tool_result":
      return {
        kind: "tool-result",
        tool: toolNames.get(block.tool_use_id) ?? block.tool_use_id,
        text: resultText(block.content),
        refused: block.is_error === true,
      };
    default:
      return { kind: "transport", label: block.type, text: json(block) };
  }
};

const messageEntries = (
  { role, content, ...settings }: MessageParam,
  toolNames: Map<string, string>,
): TranscriptEntry[] => [
  ...(typeof content === "string"
    ? [blockEntry({ type: "text", text: content }, role, toolNames)]
    : content.map((block) => blockEntry(block, role, toolNames))),
  // A system message's settings, the pass's effort, hold from where it is on.
  ...(Object.keys(settings).length > 0
    ? [{ kind: "transport" as const, label: "Settings from here", text: json(settings) }]
    : []),
];

/**
 * Everything a request sent: its settings, the schema the answer is held to, the system prompt, and
 * every message, a round of reading's answer and results among them.
 */
export const requestEntries = (request: Request): TranscriptEntry[] => {
  const { system, messages, output_config, ...settings } = request;
  const { format, ...output } = output_config ?? {};
  const toolNames = new Map<string, string>();
  return [
    {
      kind: "transport",
      label: "Request",
      text: json({ ...settings, ...(output_config ? { output_config: output } : {}) }),
    },
    ...(format ? [{ kind: "transport" as const, label: "Answer format", text: json(format) }] : []),
    ...(typeof system === "string"
      ? [{ kind: "system" as const, text: system }]
      : (system ?? []).map(({ text }) => ({ kind: "system" as const, text }))),
    ...messages.flatMap((message) => messageEntries(message, toolNames)),
  ];
};

/** The model's answer to a request, and why it stopped. */
export const answerEntries = (
  message: Pick<Message, "content" | "stop_reason" | "stop_details">,
): TranscriptEntry[] => [
  ...messageEntries({ role: "assistant", content: message.content }, new Map()),
  {
    kind: "transport",
    label: "Stop reason",
    text:
      message.stop_details === null
        ? String(message.stop_reason)
        : `${message.stop_reason}\n${json(message.stop_details)}`,
  },
];

const errorText = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  return error instanceof Error && error.cause instanceof Error
    ? `${text}\n${error.cause.message}`
    : text;
};

/** A request that failed: before the answer began, or with as much of it as had arrived. */
export const failureEntries = (
  error: unknown,
  partial: Pick<Message, "content"> | undefined,
): TranscriptEntry[] =>
  partial === undefined
    ? [{ kind: "transport", label: "Error", text: errorText(error) }]
    : [
        ...messageEntries({ role: "assistant", content: partial.content }, new Map()),
        { kind: "transport", label: "Stream broke off", text: errorText(error) },
      ];

/** A call's whole conversation: the last request it sent, and what came of it. */
export const apiTranscript = (sent: Request, outcome: readonly TranscriptEntry[]): Transcript => ({
  transport: API_TRANSPORT,
  entries: [...requestEntries(sent), ...outcome],
});
