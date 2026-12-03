import { z } from "zod";
import type { Transcript, TranscriptEntry } from "../../../domain/review/index.ts";
import { MODEL_ITEMS } from "./codex-output.ts";
import { INSTRUCTIONS_FILE, SCHEMA_FILE } from "./codex-request.ts";
import type { CodexRun } from "./run-codex.ts";

/** One `codex` command as it was run: its arguments with the run's directory in them. */
export interface CodexCommand {
  readonly args: readonly string[];
  readonly stdin: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly workDir?: string;
}

const valueAfter = (args: readonly string[], flag: string): string | null => {
  const at = args.indexOf(flag);
  return at === -1 ? null : (args[at + 1] ?? null);
};

const settingsOf = (command: CodexCommand): string => {
  const config = command.args.flatMap((arg, at) => (command.args[at - 1] === "-c" ? [arg] : []));
  const effort = config.find((pair) => pair.startsWith("model_reasoning_effort="));
  return JSON.stringify(
    {
      model: valueAfter(command.args, "--model"),
      effort: effort?.slice("model_reasoning_effort=".length) ?? null,
      config,
      args: ["codex", ...command.args],
      ...(command.env === undefined ? {} : { env: command.env }),
      ...(command.workDir === undefined ? {} : { workDir: command.workDir }),
    },
    null,
    2,
  );
};

/** A first `codex exec`: its settings, the instructions and schema files it reads, the prompt. */
export const requestEntries = (
  files: Readonly<Record<string, string>>,
  command: CodexCommand,
): TranscriptEntry[] => [
  { kind: "transport", label: "Request", text: settingsOf(command) },
  { kind: "system", text: files[INSTRUCTIONS_FILE] ?? "" },
  { kind: "transport", label: "Output schema", text: files[SCHEMA_FILE] ?? "" },
  { kind: "user", text: command.stdin },
];

/** A `codex exec resume` of the thread, with what megareviewer sent it. */
export const resumeEntries = (command: CodexCommand): TranscriptEntry[] => [
  { kind: "transport", label: "Resume", text: settingsOf(command) },
  { kind: "user", text: command.stdin },
];

const ItemEvent = z.object({
  type: z.enum(["item.started", "item.updated", "item.completed"]),
  item: z.object({ id: z.string().optional(), type: z.string() }).loose(),
});
const WithText = z.object({ text: z.string() });
const WithMessage = z.object({ message: z.string() });
const Event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("thread.started"), thread_id: z.string() }),
  z.object({ type: z.literal("turn.started") }),
  z.object({ type: z.literal("turn.completed"), usage: z.unknown() }),
  z.object({ type: z.literal("turn.failed"), error: WithMessage }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

const json = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

type Item = z.infer<typeof ItemEvent>["item"];

const modelItemEntry = (item: Item, line: string): TranscriptEntry | null => {
  if (item.type === "reasoning") {
    const said = WithText.safeParse(item);
    return said.success ? { kind: "thinking", text: said.data.text } : null;
  }
  if (item.type === "agent_message") {
    const said = WithText.safeParse(item);
    return said.success ? { kind: "text", text: said.data.text } : null;
  }
  if (item.type === "error") {
    const said = WithMessage.safeParse(item);
    return {
      kind: "transport",
      label: "Codex error",
      text: said.success ? said.data.message : line,
    };
  }
  return null;
};

const toolInput = (item: Item): string => {
  const { type: _type, ...input } = item;
  return JSON.stringify(input);
};

/**
 * A `--json` stream's lines as entries, in order. An item's later events update its entry in
 * place, so an item cut off by a kill still shows what it had; a tool's later events are its result.
 */
export const streamEntries = (lines: readonly string[]): TranscriptEntry[] => {
  const entries: TranscriptEntry[] = [];
  const at = new Map<string, number>();
  const put = (key: string | null, entry: TranscriptEntry) => {
    const index = key === null ? undefined : at.get(key);
    if (index !== undefined) {
      entries[index] = entry;
      return;
    }
    if (key !== null) at.set(key, entries.length);
    entries.push(entry);
  };
  const unknown = (line: string) => put(null, { kind: "transport", label: "Event", text: line });

  for (const line of lines) {
    const event = json(line);
    const itemEvent = ItemEvent.safeParse(event);
    if (itemEvent.success) {
      const { item } = itemEvent.data;
      const id = item.id ?? null;
      if (MODEL_ITEMS.has(item.type)) {
        const entry = modelItemEntry(item, line);
        if (entry === null) unknown(line);
        else put(id, entry);
        continue;
      }
      const called = id !== null && at.has(`call:${id}`);
      if (!called) {
        put(id === null ? null : `call:${id}`, {
          kind: "tool-call",
          tool: item.type,
          input: toolInput(item),
        });
      } else {
        put(`result:${id}`, {
          kind: "tool-result",
          tool: item.type,
          text: toolInput(item),
          refused: false,
        });
      }
      continue;
    }
    const known = Event.safeParse(event);
    if (!known.success) {
      unknown(line);
      continue;
    }
    const data = known.data;
    switch (data.type) {
      case "thread.started":
        put(null, { kind: "transport", label: "Thread", text: data.thread_id });
        break;
      case "turn.started":
        break;
      case "turn.completed":
        put(null, { kind: "transport", label: "Usage", text: JSON.stringify(data.usage) });
        break;
      case "turn.failed":
        put(null, { kind: "transport", label: "Turn failed", text: data.error.message });
        break;
      case "error":
        put(null, { kind: "transport", label: "Codex error", text: data.message });
        break;
    }
  }
  return entries;
};

const STOPPED: Record<NonNullable<CodexRun["killed"]>, string> = {
  rejected: "megareviewer killed Codex at the line above.",
  timeout: "megareviewer killed Codex for running too long.",
  closed: "megareviewer killed Codex because it was closing.",
};

/** What one `codex` process wrote and how it ended. */
export const runEntries = (ran: CodexRun): TranscriptEntry[] => {
  if (!ran.started) {
    return [{ kind: "transport", label: "Not started", text: "Codex couldn't be started." }];
  }
  const ended: TranscriptEntry[] = [];
  if (ran.stderr !== "") ended.push({ kind: "transport", label: "stderr", text: ran.stderr });
  if (ran.killed !== null) {
    ended.push({ kind: "transport", label: "Stopped", text: STOPPED[ran.killed] });
  } else if (ran.code !== 0) {
    ended.push({ kind: "transport", label: "Exit", text: `Codex exited with code ${ran.code}.` });
  }
  return [...streamEntries(ran.lines), ...ended];
};

export const codexTransport = (version?: string): string =>
  version === undefined ? "Codex" : `Codex ${version}`;

/**
 * A call's transcript as its commands run. Nothing was sent to the model when the first command
 * didn't start, so then there's none.
 */
export const createCodexTranscript = (version?: string) => {
  const entries: TranscriptEntry[] = [];
  let sent = false;
  let ended = false;
  return {
    request(files: Readonly<Record<string, string>>, command: CodexCommand): void {
      entries.push(...requestEntries(files, command));
    },
    resume(command: CodexCommand): void {
      entries.push(...resumeEntries(command));
    },
    ran(ran: CodexRun): void {
      sent ||= ran.started;
      entries.push(...runEntries(ran));
    },
    /** Hands the transcript over once, adding why megareviewer failed the call when it did. */
    end(onTranscript: ((transcript: Transcript) => void) | undefined, failure?: string): void {
      if (ended || !sent) return;
      ended = true;
      const failed: TranscriptEntry[] =
        failure === undefined ? [] : [{ kind: "transport", label: "Failed", text: failure }];
      onTranscript?.({ transport: codexTransport(version), entries: [...entries, ...failed] });
    },
  };
};

export type CodexTranscript = ReturnType<typeof createCodexTranscript>;
