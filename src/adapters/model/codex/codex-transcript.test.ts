import { describe, expect, it } from "vitest";
import type { Transcript } from "../../../domain/review/index.ts";
import { codexArgs, INSTRUCTIONS_FILE, SCHEMA_FILE } from "./codex-request.ts";
import {
  createCodexTranscript,
  requestEntries,
  runEntries,
  streamEntries,
} from "./codex-transcript.ts";
import { recordedLines, syntheticLines } from "./fixtures/fake-run-codex.ts";
import type { CodexRun } from "./run-codex.ts";

const line = (event: unknown) => JSON.stringify(event);
const item = (kind: "item.started" | "item.updated" | "item.completed", body: object) =>
  line({ type: kind, item: body });

const ranWith = (run: Partial<CodexRun>): CodexRun => ({
  code: 0,
  started: true,
  lines: [],
  stderr: "",
  killed: null,
  ...run,
});

describe("requestEntries", () => {
  it("gives the settings, the instructions, the schema and the prompt, whole", () => {
    const args = codexArgs("gpt-6-luna", "high", "/tmp/run");
    const [settings, ...rest] = requestEntries(
      { [INSTRUCTIONS_FILE]: "Review it.", [SCHEMA_FILE]: '{"type":"object"}' },
      { args, stdin: "Task: intent.", env: { CODEX_HOME: "/tmp/run/home" } },
    );
    expect(rest).toEqual([
      { kind: "system", text: "Review it." },
      { kind: "transport", label: "Output schema", text: '{"type":"object"}' },
      { kind: "user", text: "Task: intent." },
    ]);
    expect(settings?.kind === "transport" && settings.label).toBe("Request");
    const parsed: unknown = JSON.parse(settings?.kind === "transport" ? settings.text : "");
    expect(parsed).toMatchObject({
      model: "gpt-6-luna",
      effort: "high",
      config: expect.arrayContaining([
        "model_reasoning_effort=high",
        "model_instructions_file=/tmp/run/instructions.md",
        "web_search=disabled",
      ]),
      args: ["codex", ...args],
      env: { CODEX_HOME: "/tmp/run/home" },
    });
  });
});

describe("streamEntries", () => {
  it("maps a recorded pass in order, Codex's own error item and the usage among it", () => {
    const lines = recordedLines("intent");
    const entries = streamEntries(lines);
    expect(entries.map((entry) => (entry.kind === "transport" ? entry.label : entry.kind))).toEqual(
      ["Thread", "Codex error", "text", "Usage"],
    );
    const text = entries[2]?.kind === "text" ? entries[2].text : "";
    expect(item("item.completed", { id: "item_1", type: "agent_message", text })).toBe(lines[3]);
  });

  it("gives reasoning as thinking", () => {
    expect(
      streamEntries([item("item.completed", { id: "i", type: "reasoning", text: "Reading." })]),
    ).toEqual([{ kind: "thinking", text: "Reading." }]);
  });

  it("updates an item's entry in place, so a cut-off item keeps what it had", () => {
    expect(
      streamEntries([
        item("item.started", { id: "a", type: "agent_message", text: "{" }),
        item("item.completed", { id: "r", type: "reasoning", text: "Hm." }),
        item("item.updated", { id: "a", type: "agent_message", text: '{"answer"' }),
      ]),
    ).toEqual([
      { kind: "text", text: '{"answer"' },
      { kind: "thinking", text: "Hm." },
    ]);
  });

  it("gives a tool's first item as its call, with everything but its type", () => {
    const lines = recordedLines("command");
    const entries = streamEntries(lines.slice(0, 3));
    expect(entries.at(-1)).toEqual({
      kind: "tool-call",
      tool: "command_execution",
      input: JSON.stringify({
        id: "item_0",
        command: "/bin/zsh -lc 'curl -s -m 5 http://127.0.0.1:8765/shell-enabled'",
        aggregated_output: "",
        exit_code: null,
        status: "in_progress",
      }),
    });
  });

  it("gives a tool's later items as its result", () => {
    const entries = streamEntries(recordedLines("mcp-call"));
    expect(entries.map((entry) => entry.kind)).toEqual([
      "transport",
      "tool-call",
      "tool-result",
      "tool-call",
      "tool-result",
      "text",
      "transport",
    ]);
    expect(entries[2]).toMatchObject({ tool: "mcp_tool_call", refused: false });
    expect(entries[2]?.kind === "tool-result" && entries[2].text).toContain('{\\"resources\\":[]}');
  });

  it("keeps Codex's errors, a failed turn and an event it doesn't know whole", () => {
    const strange = line({ type: "session.configured", model: "gpt-6-luna" });
    const entries = streamEntries([...syntheticLines("usage-limit"), strange, "not json"]);
    expect(entries).toEqual([
      { kind: "transport", label: "Thread", text: "00000000-0000-0000-0000-000000000001" },
      {
        kind: "transport",
        label: "Codex error",
        text: "You've hit your usage limit. Upgrade to Pro or try again later.",
      },
      {
        kind: "transport",
        label: "Turn failed",
        text: "You've hit your usage limit. Upgrade to Pro or try again later.",
      },
      { kind: "transport", label: "Event", text: strange },
      { kind: "transport", label: "Event", text: "not json" },
    ]);
  });

  it("keeps a model item it can't read as an event", () => {
    const odd = item("item.completed", { id: "i", type: "agent_message" });
    expect(streamEntries([odd])).toEqual([{ kind: "transport", label: "Event", text: odd }]);
  });
});

describe("runEntries", () => {
  it("says how a process ended when it didn't end well", () => {
    expect(runEntries(ranWith({ started: false, code: null }))).toEqual([
      { kind: "transport", label: "Not started", text: "Codex couldn't be started." },
    ]);
    expect(runEntries(ranWith({ code: 2, stderr: "error: unexpected argument" }))).toEqual([
      { kind: "transport", label: "stderr", text: "error: unexpected argument" },
      { kind: "transport", label: "Exit", text: "Codex exited with code 2." },
    ]);
    expect(runEntries(ranWith({ code: null, killed: "rejected" })).at(-1)).toEqual({
      kind: "transport",
      label: "Stopped",
      text: "megareviewer killed Codex at the line above.",
    });
  });

  it("says nothing more of a process that ended well", () => {
    expect(runEntries(ranWith({ lines: recordedLines("intent") }))).toEqual(
      streamEntries(recordedLines("intent")),
    );
  });
});

describe("createCodexTranscript", () => {
  const request = { args: ["exec"], stdin: "Task: intent." };

  it("hands the transcript over once, named after Codex's version, with why it failed", () => {
    const given: Transcript[] = [];
    const transcript = createCodexTranscript("0.162.0");
    transcript.request({}, request);
    transcript.ran(ranWith({ lines: recordedLines("intent") }));
    transcript.end((it) => given.push(it), "the answer isn't JSON");
    transcript.end((it) => given.push(it));
    expect(given).toHaveLength(1);
    expect(given[0]?.transport).toBe("Codex 0.162.0");
    expect(given[0]?.entries.at(-1)).toEqual({
      kind: "transport",
      label: "Failed",
      text: "the answer isn't JSON",
    });
  });

  it("is just Codex when its version isn't known", () => {
    const given: Transcript[] = [];
    const transcript = createCodexTranscript();
    transcript.request({}, request);
    transcript.ran(ranWith({}));
    transcript.end((it) => given.push(it));
    expect(given[0]?.transport).toBe("Codex");
  });

  it("hands none over when Codex never started", () => {
    const given: Transcript[] = [];
    const transcript = createCodexTranscript();
    transcript.request({}, request);
    transcript.ran(ranWith({ started: false, code: null }));
    transcript.end((it) => given.push(it), "Codex couldn't be started.");
    expect(given).toEqual([]);
  });
});
