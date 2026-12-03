import { z } from "zod";
import type { Transcript, TranscriptEntry } from "../../../domain/review/index.ts";
import { describeHttpError, type OpencodeHttpError } from "./opencode-client.ts";
import { AGENT_PERMISSIONS, agentSystem, type OpencodeRequest } from "./opencode-request.ts";

/** What a call's session held when it ended. */
export interface OpencodeHeld {
  /** The session's messages as the server gave them; undefined when they were never read. */
  readonly messages: unknown;
  /** The server's failures, in order. */
  readonly failures: readonly OpencodeHttpError[];
}

const Message = z.object({ type: z.string() }).loose();
const Messages = z.object({ data: z.array(Message) }).loose();

const User = z.object({ type: z.literal("user"), text: z.string() }).loose();
const Synthetic = z
  .object({ type: z.literal("synthetic"), text: z.string(), description: z.string().optional() })
  .loose();
const Assistant = z
  .object({
    type: z.literal("assistant"),
    content: z.array(z.object({ type: z.string() }).loose()),
  })
  .loose();
const Idle = z.object({ type: z.literal("idle") }).loose();

const Said = z.object({ type: z.enum(["text", "reasoning"]), text: z.string() }).loose();
const Tool = z
  .object({
    type: z.literal("tool"),
    name: z.string().optional(),
    state: z
      .object({
        status: z.string(),
        input: z.unknown().optional(),
        content: z.array(z.unknown()).optional(),
        error: z.unknown().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();
const TextPart = z.object({ type: z.literal("text"), text: z.string() }).loose();
const Reason = z.union([z.string(), z.object({ message: z.string() }).loose()]);

const json = (value: unknown): string => JSON.stringify(value ?? null, null, 2);

const transport = (label: string, text: string): TranscriptEntry => ({
  kind: "transport",
  label,
  text,
});

/** What megareviewer asked of the server: the agent, the model and what the session may do. */
const settingsOf = ({ session }: OpencodeRequest): TranscriptEntry[] => [
  transport("provider", session.model.providerID),
  transport("model", session.model.id),
  transport("agent", session.agent),
  transport("variant", session.model.variant ?? "the model's default"),
  ...(session.location === undefined ? [] : [transport("directory", session.location.directory)]),
  transport(
    "permissions",
    [...AGENT_PERMISSIONS, ...(session.permissions ?? [])]
      .map(({ effect, action, resource }) => `${effect} ${action} ${resource}`)
      .join("\n"),
  ),
];

const resultText = (content: readonly unknown[]): string =>
  content
    .map((part) => {
      const text = TextPart.safeParse(part);
      return text.success ? text.data.text : json(part);
    })
    .join("\n");

const reasonText = (error: unknown): string => {
  const reason = Reason.safeParse(error);
  if (!reason.success) return json(error);
  return typeof reason.data === "string" ? reason.data : reason.data.message;
};

/** A tool part as its call and, once it ran, its result. */
const toolEntries = (item: z.infer<typeof Tool>): TranscriptEntry[] => {
  const tool = item.name ?? "a tool";
  const state = item.state;
  const call: TranscriptEntry = { kind: "tool-call", tool, input: json(state?.input ?? null) };
  if (state?.status === "completed") {
    return [
      call,
      { kind: "tool-result", tool, text: resultText(state.content ?? []), refused: false },
    ];
  }
  if (state?.status === "error") {
    return [call, { kind: "tool-result", tool, text: reasonText(state.error), refused: true }];
  }
  return [call, transport("tool unfinished", `${tool}: ${state?.status ?? "no state"}`)];
};

const itemEntries = (item: { readonly type: string }): TranscriptEntry[] => {
  const said = Said.safeParse(item);
  if (said.success) {
    if (said.data.type === "text") return [{ kind: "text", text: said.data.text }];
    return said.data.text === "" ? [] : [{ kind: "thinking", text: said.data.text }];
  }
  const tool = Tool.safeParse(item);
  if (tool.success) return toolEntries(tool.data);
  return [transport(item.type, json(item))];
};

const messageEntries = (
  message: z.infer<typeof Message>,
  prompt: string,
): readonly TranscriptEntry[] => {
  const user = User.safeParse(message);
  // The prompt megareviewer sent is already the transcript's.
  if (user.success) {
    return user.data.text === prompt ? [] : [{ kind: "user", text: user.data.text }];
  }
  const assistant = Assistant.safeParse(message);
  if (assistant.success) {
    const { content, ...end } = assistant.data;
    return [...content.flatMap(itemEntries), transport("step end", json(end))];
  }
  if (Idle.safeParse(message).success) return [transport("turn end", json(message))];
  const synthetic = Synthetic.safeParse(message);
  if (synthetic.success) {
    return [transport(synthetic.data.description ?? "synthetic", synthetic.data.text)];
  }
  return [transport(message.type, json(message))];
};

const sessionEntries = (messages: unknown, prompt: string): readonly TranscriptEntry[] => {
  if (messages === undefined) return [];
  const parsed = Messages.safeParse(messages);
  if (!parsed.success) return [transport("messages", json(messages))];
  return parsed.data.data.flatMap((message) => messageEntries(message, prompt));
};

/**
 * A call's whole conversation: the agent's system prompt and the PR's entries, the session's
 * settings, the prompt, then every message of the session in the order the server gave them.
 */
export const opencodeTranscript = (
  version: string | null,
  request: OpencodeRequest,
  held: OpencodeHeld,
): Transcript => {
  const system = agentSystem(request.session.agent);
  const instructions: TranscriptEntry[] = [
    ...(system === null ? [] : [system]),
    ...request.entries.map((entry) => entry.value),
  ].map((text) => ({ kind: "system", text }));
  return {
    transport: version === null ? "opencode" : `opencode ${version}`,
    entries: [
      ...instructions,
      ...settingsOf(request),
      { kind: "user", text: request.prompt },
      ...sessionEntries(held.messages, request.prompt),
      ...held.failures.map((failure) => transport("error", describeHttpError(failure))),
    ],
  };
};
