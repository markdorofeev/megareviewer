import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "../../../domain/review/index.ts";
import { SYSTEM_PROMPT } from "../shared/prompts/system.ts";
import { recorded, recordedReads } from "./fixtures/fake-opencode-client.ts";
import { opencodeRequest } from "./opencode-request.ts";
import { opencodeTranscript } from "./opencode-transcript.ts";

const haiku = { providerID: "anthropic", id: "claude-haiku-5-5" };
const request = opencodeRequest("intent", "the PR", "Task: intent.", haiku, {
  variants: ["low", "medium", "high"],
});

const entriesOf = (messages: unknown) =>
  opencodeTranscript(null, request, { messages, failures: [] }).entries;

const kinds = (entries: readonly TranscriptEntry[]) =>
  entries.map((entry) => (entry.kind === "transport" ? `transport:${entry.label}` : entry.kind));

describe("opencodeTranscript", () => {
  it("starts with the agent's system prompt, the PR's entries, the settings and the prompt", () => {
    const transcript = opencodeTranscript("2.3.0", request, { messages: undefined, failures: [] });
    expect(transcript.transport).toBe("opencode 2.3.0");
    expect(transcript.entries).toEqual([
      { kind: "system", text: SYSTEM_PROMPT },
      { kind: "system", text: request.entries[0]?.value },
      { kind: "transport", label: "provider", text: "anthropic" },
      { kind: "transport", label: "model", text: "claude-haiku-5-5" },
      { kind: "transport", label: "agent", text: "megareviewer" },
      { kind: "transport", label: "variant", text: "medium" },
      { kind: "transport", label: "permissions", text: "deny * *" },
      { kind: "user", text: request.prompt },
    ]);
  });

  it("names opencode alone when its version isn't known", () => {
    expect(opencodeTranscript(null, request, { messages: [], failures: [] }).transport).toBe(
      "opencode",
    );
  });

  it("gives a session with a harness its directory and its leave to read each file", () => {
    const reading = opencodeRequest("intent", "", "Task: intent.", haiku, {
      harness: { directory: "/tmp/run", files: new Set(["harness/CLAUDE.md"]) },
    });
    const { entries } = opencodeTranscript(null, reading, { messages: undefined, failures: [] });
    expect(entries).toContainEqual({ kind: "transport", label: "directory", text: "/tmp/run" });
    expect(entries).toContainEqual({
      kind: "transport",
      label: "permissions",
      text: "deny * *\nallow read harness/CLAUDE.md",
    });
    expect(entries).toContainEqual({
      kind: "transport",
      label: "variant",
      text: "the model's default",
    });
  });

  it("keeps the session's messages, step and turn ends in the order given", () => {
    const entries = entriesOf(recordedReads("reads-range")).slice(8);
    expect(kinds(entries)).toEqual([
      "user",
      "tool-call",
      "tool-result",
      "transport:step end",
      "text",
      "transport:step end",
      "transport:turn end",
    ]);
    const end = entries[3];
    expect(end?.kind === "transport" ? JSON.parse(end.text) : null).toMatchObject({
      type: "assistant",
      finish: expect.any(String),
      tokens: expect.any(Object),
    });
  });

  it("keeps reasoning as thinking, unless it's empty", () => {
    const reasoning = [
      { type: "reasoning", text: "" },
      { type: "reasoning", text: "Checking the cache key." },
      { type: "text", text: "{}" },
    ];
    expect(entriesOf({ data: [{ type: "assistant", content: reasoning }] }).slice(8, 10)).toEqual([
      { kind: "thinking", text: "Checking the cache key." },
      { kind: "text", text: "{}" },
    ]);
  });

  it("leaves out the session's copy of the prompt, and keeps a user message it didn't send", () => {
    const sent = { type: "user", text: request.prompt };
    const other = { type: "user", text: "Something else" };
    expect(entriesOf({ data: [sent, other] }).slice(8)).toEqual([
      { kind: "user", text: "Something else" },
    ]);
  });

  it("gives a tool's call and its result, refused when it errored", () => {
    const entries = entriesOf(recordedReads("reads-refused"));
    expect(entries).toContainEqual({
      kind: "tool-call",
      tool: "read",
      input: JSON.stringify({ path: "docs/notes.md" }, null, 2),
    });
    expect(entries).toContainEqual({
      kind: "tool-result",
      tool: "read",
      text: "Read file docs/notes.md, lines 1-3\n1: # Notes\n2: \n3: The marker is MARKER-52c0de-INSIDE.",
      refused: false,
    });
    expect(entries).toContainEqual({
      kind: "tool-result",
      tool: "read",
      text: "Permission denied: external_directory",
      refused: true,
    });
  });

  it("says a tool that hadn't finished when the session ended", () => {
    const tool = { type: "tool", name: "bash", state: { status: "running", input: { cmd: "ls" } } };
    expect(entriesOf({ data: [{ type: "assistant", content: [tool] }] }).slice(8, 10)).toEqual([
      { kind: "tool-call", tool: "bash", input: JSON.stringify({ cmd: "ls" }, null, 2) },
      { kind: "transport", label: "tool unfinished", text: "bash: running" },
    ]);
  });

  it("keeps what opencode loaded by itself under its description", () => {
    const loaded = entriesOf(recordedReads("reads-nested")).find(
      (entry) => entry.kind === "transport" && entry.label === "Loaded docs/AGENTS.md",
    );
    expect(loaded?.kind === "transport" ? loaded.text : null).toMatch(/^Instructions from: /);
  });

  it("keeps a message or a part it doesn't know whole", () => {
    const shell = { type: "shell", command: "curl http://127.0.0.1:8766", status: "exited" };
    const image = { type: "image", url: "file:///x.png" };
    const entries = entriesOf({
      data: [shell, { type: "assistant", content: [image] }],
    }).slice(8);
    expect(entries.slice(0, 2)).toEqual([
      { kind: "transport", label: "shell", text: JSON.stringify(shell, null, 2) },
      { kind: "transport", label: "image", text: JSON.stringify(image, null, 2) },
    ]);
  });

  it("keeps messages in a shape it doesn't know whole", () => {
    expect(entriesOf({ messages: "?" }).slice(8)).toEqual([
      { kind: "transport", label: "messages", text: JSON.stringify({ messages: "?" }, null, 2) },
    ]);
  });

  it("ends with the server's failures", () => {
    const { entries } = opencodeTranscript(null, request, {
      messages: recorded("provider-error"),
      failures: [{ kind: "timeout" }],
    });
    expect(entries.at(-1)).toEqual({
      kind: "transport",
      label: "error",
      text: "opencode's server didn't answer in time",
    });
    expect(kinds(entries)).toContain("transport:turn end");
  });
});
