import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { GUARDRAIL_CALL } from "../shared/guardrail-call.ts";
import { SYSTEM_PROMPT } from "../shared/prompts/system.ts";
import {
  answerEntries,
  apiTranscript,
  failureEntries,
  requestEntries,
} from "./claude-transcript.ts";
import type { Message } from "./message.ts";
import { READ_FILE } from "./read-file.ts";
import { afterReading, oneCallRequest, passRequest } from "./request.ts";

const message = (
  content: Message["content"],
  stop: Pick<Message, "stop_reason" | "stop_details"> = {
    stop_reason: "end_turn",
    stop_details: null,
  },
): Pick<Message, "content" | "stop_reason" | "stop_details"> => ({ content, ...stop });

describe("requestEntries", () => {
  const request = passRequest(
    "findings",
    "<pull_request_data>PR</pull_request_data>",
    "Task: findings.",
    "claude-haiku-5-5",
    true,
    "high",
  );

  it("writes a pass's settings, its system prompt, the PR, the pass's effort and its task", () => {
    const [settings, ...rest] = requestEntries(request);
    expect(settings).toMatchObject({ kind: "transport", label: "Request" });
    expect(JSON.parse(settings?.kind === "transport" ? settings.text : "")).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 64_000,
      betas: ["mid-conversation-output-config-2026-07-01"],
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      tools: [READ_FILE],
    });
    expect(rest).toEqual([
      { kind: "system", text: SYSTEM_PROMPT },
      { kind: "user", text: "<pull_request_data>PR</pull_request_data>" },
      {
        kind: "transport",
        label: "Settings from here",
        text: JSON.stringify({ output_config: { effort: "high" } }, null, 2),
      },
      { kind: "user", text: expect.stringMatching(/^Task: findings\./) },
    ]);
  });

  it("writes each round of reading: the model's blocks, then the results it was given, by tool", () => {
    const asked: Message["content"] = [
      { type: "thinking", thinking: "Which rules apply?", signature: "c2ln" },
      { type: "redacted_thinking", data: "opaque" },
      { type: "text", text: "Reading the rules.", citations: null },
      { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "RULES.md" } },
      { type: "tool_use", id: "toolu_2", name: "read_file", input: { path: "/etc/hosts" } },
    ];
    const entries = requestEntries(
      afterReading(request, [
        {
          asked,
          given: [
            { type: "tool_result", tool_use_id: "toolu_1", content: "No raw SQL." },
            {
              type: "tool_result",
              tool_use_id: "toolu_2",
              is_error: true,
              content: [{ type: "text", text: "/etc/hosts isn't one of the files to read." }],
            },
          ],
        },
      ]),
    );
    expect(entries.slice(5)).toEqual([
      { kind: "thinking", text: "Which rules apply?" },
      {
        kind: "transport",
        label: "redacted_thinking",
        text: JSON.stringify({ type: "redacted_thinking", data: "opaque" }, null, 2),
      },
      { kind: "text", text: "Reading the rules." },
      { kind: "tool-call", tool: "read_file", input: '{"path":"RULES.md"}' },
      { kind: "tool-call", tool: "read_file", input: '{"path":"/etc/hosts"}' },
      { kind: "tool-result", tool: "read_file", text: "No raw SQL.", refused: false },
      {
        kind: "tool-result",
        tool: "read_file",
        text: "/etc/hosts isn't one of the files to read.",
        refused: true,
      },
    ]);
  });

  it("writes a call's answer format apart from its settings", () => {
    const entries = requestEntries(oneCallRequest(GUARDRAIL_CALL, "<guardrail_data/>"));
    const [settings, format, system, user] = entries;
    expect(settings?.kind === "transport" && JSON.parse(settings.text).output_config).toEqual({
      effort: "medium",
    });
    expect(format).toEqual({
      kind: "transport",
      label: "Answer format",
      text: JSON.stringify(GUARDRAIL_CALL.format, null, 2),
    });
    expect(system).toEqual({ kind: "system", text: GUARDRAIL_CALL.systemPrompt });
    expect(user).toEqual({ kind: "user", text: "<guardrail_data/>" });
    expect(entries).toHaveLength(4);
  });
});

describe("answerEntries", () => {
  it("writes the answer, then why it stopped", () => {
    expect(
      answerEntries(message([{ type: "text", text: '{"answer":{}}', citations: null }])),
    ).toEqual([
      { kind: "text", text: '{"answer":{}}' },
      { kind: "transport", label: "Stop reason", text: "end_turn" },
    ]);
  });

  it("writes a refusal's details with its stop reason", () => {
    const details = {
      type: "refusal",
      category: "cyber",
      explanation: "Cyber harm.",
      fallback_credit_token: null,
      fallback_has_prefill_claim: null,
      recommended_model: null,
    } as const;
    expect(answerEntries(message([], { stop_reason: "refusal", stop_details: details }))).toEqual([
      {
        kind: "transport",
        label: "Stop reason",
        text: `refusal\n${JSON.stringify(details, null, 2)}`,
      },
    ]);
  });
});

describe("failureEntries", () => {
  it("writes an error that came before any answer", () => {
    const error = new Anthropic.APIConnectionError({ cause: new TypeError("fetch failed") });
    expect(failureEntries(error, undefined)).toEqual([
      { kind: "transport", label: "Error", text: "Connection error.\nfetch failed" },
    ]);
  });

  it("writes what arrived of an answer before its stream broke off", () => {
    const partial = message([{ type: "text", text: '{"answer":{"pa', citations: null }], {
      stop_reason: null,
      stop_details: null,
    });
    expect(failureEntries(new Error("Overloaded"), partial)).toEqual([
      { kind: "text", text: '{"answer":{"pa' },
      { kind: "transport", label: "Stream broke off", text: "Overloaded" },
    ]);
  });
});

it("names the transport, with what was sent before what came of it", () => {
  const sent = oneCallRequest(GUARDRAIL_CALL, "<guardrail_data/>");
  const outcome = failureEntries("refused", undefined);
  expect(apiTranscript(sent, outcome)).toEqual({
    transport: "Anthropic API",
    entries: [...requestEntries(sent), ...outcome],
  });
});
