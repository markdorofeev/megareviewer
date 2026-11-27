import { describe, expect, it } from "vitest";
import { MAX_RECORDED, parseClaudeCodeStream, parseSession } from "./claude-code-output.ts";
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
    });
  });

  it("counts the turn of an answer Claude Code refused, with why it did", () => {
    const refused = {
      turns: 2,
      refusals: [
        'Output does not match required schema: /verdict: must be equal to one of the allowed values: ["yes","no"]',
      ],
      emptySearches: [],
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
    });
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
