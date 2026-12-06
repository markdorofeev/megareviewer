import { describe, expect, it } from "vitest";
import {
  MAX_RECORDED,
  parseClaudeCodeStream,
  parseSession,
  watchRefusals,
} from "./claude-code-output.ts";
import { recordedLines } from "./fixtures/fake-run-claude.ts";

describe("parseClaudeCodeStream", () => {
  it("reads the session, the plan's window and the answer from a recorded pass", () => {
    const stream = parseClaudeCodeStream(recordedLines("intent"));
    expect(stream.init).toEqual({
      tools: ["StructuredOutput"],
      mcpServers: [],
      apiKeySource: "none",
      version: "2.1.303",
      model: null,
    });
    expect(stream.models).toEqual(["claude-haiku-5-5"]);
    expect(stream.rateLimit).toMatchObject({ status: "allowed", window: "five_hour" });
    expect(stream.error).toBeNull();
    expect(stream.result).toMatchObject({
      isError: false,
      subtype: "success",
      structuredOutput: { answer: { pass: "intent" } },
    });
  });

  it("reads the error Claude Code made up when it isn't signed in", () => {
    expect(parseClaudeCodeStream(recordedLines("not-signed-in")).error).toEqual({
      code: "authentication_failed",
      text: "Not logged in · Please run /login",
    });
  });

  it("ignores lines that aren't events it knows", () => {
    const stream = parseClaudeCodeStream([
      "not json",
      JSON.stringify({ type: "system", subtype: "thinking_tokens", estimated_tokens: 50 }),
      JSON.stringify({ type: "something_new" }),
    ]);
    expect(stream).toEqual({ init: null, rateLimit: null, error: null, result: null, models: [] });
  });

  it("reads the model a session was started on, and each model that answered once", () => {
    const [init = "", ...rest] = recordedLines("intent");
    const stream = parseClaudeCodeStream([
      JSON.stringify({ ...JSON.parse(init), model: "claude-opus-5-5" }),
      ...rest,
      JSON.stringify({ type: "assistant", message: { model: "claude-sonnet-5-5", content: [] } }),
    ]);
    expect(stream.init?.model).toBe("claude-opus-5-5");
    expect(stream.models).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
  });
});

describe("parseSession", () => {
  it("counts one turn for a pass that answered at once", () => {
    expect(parseSession(recordedLines("intent"))).toEqual({
      turns: 1,
      refusals: [],
      emptySearches: [],
      stopped: false,
    });
  });

  it("counts the turn of an answer Claude Code refused, with why it did", () => {
    const refused = {
      turns: 2,
      refusals: ['It didn\'t match the answer\'s schema: verdict must be one of "yes", "no"'],
      emptySearches: [],
      stopped: false,
    };
    expect(parseSession(recordedLines("refused"))).toEqual(refused);
    expect(parseSession(recordedLines("refused-partial"))).toEqual(refused);
  });

  it("records each search that found nothing, in either mode, where it looked", () => {
    expect(parseSession(recordedLines("empty-search"))).toEqual({
      turns: 3,
      refusals: [],
      emptySearches: [
        { pattern: "zebra", path: "." },
        { pattern: "zebra", path: "." },
      ],
      stopped: false,
    });
  });

  it("counts one turn for a message whose first read's result came before its second read", () => {
    const read = (message: string, id: string) =>
      JSON.stringify({
        type: "assistant",
        message: {
          id: message,
          content: [{ type: "tool_use", id, name: "Read", input: { file_path: "a.md" } }],
        },
      });
    const result = (id: string) =>
      JSON.stringify({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: id, content: "text" }] },
      });
    const usage = { input_tokens: 2, cache_read_input_tokens: 9, output_tokens: 7 };
    const lines = [
      read("msg_1", "toolu_1"),
      result("toolu_1"),
      read("msg_1", "toolu_2"),
      result("toolu_2"),
      JSON.stringify({ type: "stream_event", event: { type: "message_delta", usage } }),
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_2",
          content: [{ type: "tool_use", id: "toolu_3", name: "StructuredOutput", input: {} }],
        },
      }),
    ];
    expect(parseSession(lines).turns).toBe(2);
  });

  it("counts no search that showed lines, and cuts a long reason", () => {
    const reads = parseSession(recordedLines("reads"));
    expect(reads.emptySearches).toEqual([]);
    const lines = recordedLines("refused").map((line) =>
      line.replace("Output does not match", `${"x".repeat(400)} Output does not match`),
    );
    const [reason = ""] = parseSession(lines).refusals;
    expect(reason).toHaveLength(MAX_RECORDED);
    expect(reason.endsWith("…")).toBe(true);
  });

  it("counts no turn for an error Claude Code made up", () => {
    expect(parseSession(recordedLines("not-signed-in")).turns).toBe(0);
  });
});

describe("watchRefusals", () => {
  const stopAt = (lines: readonly string[], takes: (answer: unknown) => boolean) => {
    const watch = watchRefusals(takes);
    const at = lines.findIndex((line) => watch.see(line));
    return { at, line: lines[at], taken: watch.taken() };
  };

  it("stops right after the refused turn's final usage, with that turn's usage", () => {
    const lines = recordedLines("refused-partial");
    const { at, line, taken } = stopAt(lines, () => true);
    expect(line).toContain('"message_delta"');
    expect(lines.slice(0, at).some((one) => one.includes("does not match required schema"))).toBe(
      true,
    );
    expect(lines.slice(0, at).some((one) => one.includes('"note":"second"'))).toBe(false);
    expect(taken).toEqual({
      answer: { verdict: "maybe", note: "first" },
      turns: [{ inputTokens: 2, cacheReadTokens: 826, cacheWriteTokens: 363, outputTokens: 171 }],
    });
  });

  it("never stops for a refused answer the checks don't take", () => {
    const seen: unknown[] = [];
    const { at } = stopAt(recordedLines("refused-partial"), (answer) => {
      seen.push(answer);
      return false;
    });
    expect(at).toBe(-1);
    expect(seen).toEqual([{ verdict: "maybe", note: "first" }]);
  });

  it("never stops a session without partial events, which has no turn's final usage", () => {
    expect(stopAt(recordedLines("refused"), () => true).at).toBe(-1);
  });

  it("never stops for an answer Claude Code took", () => {
    expect(stopAt(recordedLines("intent"), () => true).at).toBe(-1);
  });
});
