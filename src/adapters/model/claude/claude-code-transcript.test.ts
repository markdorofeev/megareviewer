import { describe, expect, it } from "vitest";
import { passCall, structuredCallRequest } from "./claude-code-request.ts";
import { claudeCodeTranscript, streamEntries } from "./claude-code-transcript.ts";
import { recordedLines, syntheticLines } from "./fixtures/fake-run-claude.ts";
import type { ClaudeRun } from "./run-claude.ts";

const kinds = (lines: readonly string[]) =>
  streamEntries(lines).map((entry) => (entry.kind === "transport" ? entry.label : entry.kind));

/** The input of each tool the recorded lines call, as Claude Code sent it. */
const inputsIn = (lines: readonly string[]): unknown[] =>
  lines.flatMap((line) => {
    const event = JSON.parse(line);
    if (event.type !== "assistant") return [];
    return event.message.content.flatMap((block: { type: string; input?: unknown }) =>
      block.type === "tool_use" ? [block.input] : [],
    );
  });

describe("streamEntries", () => {
  it("gives the recorded intent pass's session, thinking, answer, rate limit and result in order", () => {
    const lines = recordedLines("intent");
    const entries = streamEntries(lines);
    expect(kinds(lines)).toEqual([
      "Session",
      "Thinking",
      "tool-call",
      "Event",
      "Rate limit",
      "Result",
    ]);
    expect(entries[0]).toEqual({
      kind: "transport",
      label: "Session",
      text: "Model: not said\nTools: StructuredOutput\nMCP servers: none\nAPI key: none",
    });
    const [answer] = inputsIn(lines);
    expect(entries[2]).toEqual({
      kind: "tool-call",
      tool: "StructuredOutput",
      input: JSON.stringify(answer),
    });
    // A user event with nothing in it isn't one megareviewer knows, so it's kept whole.
    expect(entries[3]).toMatchObject({ text: '{"type":"user"}' });
    expect(entries[5]).toMatchObject({
      text: expect.stringMatching(/^Subtype: success\nError: no/),
    });
    expect(entries[5]).not.toMatchObject({ text: expect.stringContaining("Result:") });
  });

  it("gives an answer Claude Code refused, why in words, and the model's next try", () => {
    const lines = recordedLines("refused");
    const entries = streamEntries(lines);
    expect(kinds(lines)).toEqual([
      "Session",
      "Thinking",
      "tool-call",
      "tool-result",
      "Refused the answer",
      "Rate limit",
      "text",
      "tool-call",
      "tool-result",
      "Result",
    ]);
    expect(entries[3]).toEqual({
      kind: "tool-result",
      tool: "StructuredOutput",
      text: 'Output does not match required schema: /verdict: must be equal to one of the allowed values: ["yes","no"]',
      refused: true,
    });
    expect(entries[4]).toMatchObject({ text: expect.stringMatching(/verdict must be one of/) });
    expect(entries[6]).toMatchObject({ kind: "text", text: expect.stringMatching(/^The first/) });
    expect(entries[8]).toMatchObject({
      text: "Structured output provided successfully",
      refused: false,
    });
  });

  it("leaves out partial events and progress, which the whole messages repeat", () => {
    const partial = recordedLines("refused-partial");
    expect(kinds(partial)).toEqual(kinds(recordedLines("refused")));
    const streamed = recordedLines("findings-streamed");
    const calls = streamEntries(streamed).filter((entry) => entry.kind === "tool-call");
    expect(calls.map((call) => JSON.parse(call.input))).toEqual(inputsIn(streamed));
  });

  it("names each tool result by its call, the reads whole and a failed one refused", () => {
    const entries = streamEntries(recordedLines("reads"));
    const results = entries.flatMap((entry) => (entry.kind === "tool-result" ? [entry] : []));
    expect(results.map(({ tool, refused }) => [tool, refused])).toEqual([
      ["Read", false],
      ["Read", false],
      ["Grep", false],
      ["Grep", false],
      ["Grep", false],
      ["Read", true],
      ["StructuredOutput", false],
    ]);
    expect(results[0]?.text).toBe("1\t# Shop\n2\t\n3\t@docs/rules.md\n4\t");
    expect(entries).toContainEqual({
      kind: "tool-call",
      tool: "Read",
      input: '{"file_path":"/work/harness/docs/rules.md","offset":3,"limit":3}',
    });
  });

  it("gives what Claude Code said of a failure: its error, the rate limit and the result", () => {
    const entries = streamEntries(syntheticLines("rate-limited"));
    expect(entries.slice(1)).toEqual([
      {
        kind: "transport",
        label: "Rate limit",
        text: '{"status":"rejected","resetsAt":1794567600,"rateLimitType":"five_hour"}',
      },
      {
        kind: "transport",
        label: "Error",
        text: "rate_limit: You've hit your limit · resets 3pm",
      },
      {
        kind: "transport",
        label: "Result",
        text: [
          "Subtype: success",
          "Error: yes",
          "Stop reason: stop_sequence",
          "API error status: 429",
          "Tokens: 0 in, 0 read from cache, 0 written to cache, 0 out",
          "Cost: $0",
          "Result: You've hit your limit · resets 3pm",
        ].join("\n"),
      },
    ]);
  });

  it("keeps whole what it doesn't know: other text, another event, another block", () => {
    const retry = '{"type":"system","subtype":"api_retry","attempt":1}';
    const block = { type: "server_tool_use", id: "s1", name: "web_search" };
    expect(
      streamEntries([
        "Warning: something",
        "42",
        retry,
        JSON.stringify({ type: "assistant", message: { model: "m", content: [block] } }),
      ]),
    ).toEqual([
      { kind: "transport", label: "Output", text: "Warning: something" },
      { kind: "transport", label: "Event", text: "42" },
      { kind: "transport", label: "Event", text: retry },
      { kind: "transport", label: "Event", text: JSON.stringify(block) },
    ]);
  });

  it("gives the model's thinking when Claude Code shows it", () => {
    const thought = { type: "thinking", thinking: "The cache key changed.", signature: "x" };
    expect(
      streamEntries([JSON.stringify({ type: "assistant", message: { content: [thought] } })]),
    ).toEqual([{ kind: "thinking", text: "The cache key changed." }]);
  });
});

describe("claudeCodeTranscript", () => {
  const call = passCall("intent", "<pull_request_data>…</pull_request_data>", "Task: intent.");
  const request = structuredCallRequest(call);
  const ran = (run: Partial<ClaudeRun>): ClaudeRun => ({
    code: 0,
    started: true,
    lines: [],
    stderr: "",
    killed: null,
    ...run,
  });

  it("starts with what was sent, whole, and names Claude Code's version", () => {
    const transcript = claudeCodeTranscript(
      call,
      request,
      ran({ lines: recordedLines("intent") }),
      null,
    );
    expect(transcript.transport).toBe("Claude Code 2.1.303");
    const [system, user, schema, settings, environment] = transcript.entries;
    expect(system).toEqual({ kind: "system", text: call.systemPrompt });
    expect(user).toEqual({ kind: "user", text: "Task: intent." });
    expect(schema).toEqual({
      kind: "transport",
      label: "Answer schema",
      text: JSON.stringify(call.schema, null, 2),
    });
    expect(settings).toMatchObject({
      label: "Request",
      text: expect.stringMatching(
        new RegExp(
          `^Model: ${call.model}\\nEffort: ${call.effort}\\nCommand: claude -p --model ${call.model} --effort ${call.effort} --system-prompt-file system.txt --json-schema <the answer schema> --tools '' `,
        ),
      ),
    });
    expect(environment).toEqual({
      kind: "transport",
      label: "Environment",
      text: "CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1",
    });
    expect(transcript.entries.at(-1)).toMatchObject({ label: "Result" });
  });

  it("lists the files a call can read", () => {
    const reading = { ...call, readable: new Map([["harness/CLAUDE.md", "# Shop"]]) };
    const { entries } = claudeCodeTranscript(
      reading,
      structuredCallRequest(reading),
      ran({}),
      null,
    );
    expect(entries).toContainEqual({
      kind: "transport",
      label: "Readable files",
      text: "harness/CLAUDE.md",
    });
  });

  it("ends with why the session stopped and what the process said, on a stream without its start", () => {
    const transcript = claudeCodeTranscript(
      call,
      request,
      ran({ code: 1, stderr: "Error: boom\n", lines: [] }),
      "it tried to read /outside",
    );
    expect(transcript.transport).toBe("Claude Code");
    expect(transcript.entries.slice(-3)).toEqual([
      {
        kind: "transport",
        label: "Stopped",
        text: "megareviewer stopped it: it tried to read /outside.",
      },
      { kind: "transport", label: "Exit code", text: "1" },
      { kind: "transport", label: "Standard error", text: "Error: boom\n" },
    ]);
  });

  it("says a process megareviewer killed for running too long was stopped", () => {
    const { entries } = claudeCodeTranscript(
      call,
      request,
      ran({ code: null, killed: "timeout" }),
      null,
    );
    expect(entries.at(-1)).toEqual({
      kind: "transport",
      label: "Stopped",
      text: "megareviewer stopped it: it ran past the time limit.",
    });
  });
});
