import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { RecordingLogger } from "../../../application/testing/index.ts";
import type { Transcript } from "../../../domain/review/index.ts";
import { guardrailAnswer, guardrailInput } from "../shared/fixtures/guardrail-call.ts";
import { GUARDRAIL_CALL } from "../shared/guardrail-call.ts";
import { guardrailMessage } from "../shared/prompts/guardrails.ts";
import { createClaudeOneCall } from "./claude-one-call.ts";
import { createAnthropicFetch, type FixtureAnswer } from "./fixtures/anthropic-fetch.ts";
import errors from "./fixtures/errors.synthetic.json" with { type: "json" };
import smallFeature from "./fixtures/small-feature.synthetic.json" with { type: "json" };

const answer = JSON.stringify(guardrailAnswer);
const answered: FixtureAnswer = {
  ...smallFeature.passes.intent,
  content: [{ type: "text", text: answer, citations: null }],
};

/** Runs the guardrail call, keeping every transcript it hands over. */
const transcriptsOf = async (given: FixtureAnswer) => {
  const { fetch } = createAnthropicFetch({ guardrails: given });
  const client = new Anthropic({ apiKey: "test-key", fetch, maxRetries: 0 });
  const run = createClaudeOneCall({ client, logger: new RecordingLogger() });
  const transcripts: Transcript[] = [];
  const result = await run(GUARDRAIL_CALL, guardrailMessage(guardrailInput), {
    onTranscript: (transcript) => transcripts.push(transcript),
  });
  return { result, transcripts };
};

describe("ClaudeOneCall's transcript", () => {
  it("hands over the call once: its request, format, prompt, data and answer", async () => {
    const { result, transcripts } = await transcriptsOf(answered);
    expect(result.ok).toBe(true);
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]?.transport).toBe("Anthropic API");
    expect(transcripts[0]?.entries.slice(1)).toEqual([
      expect.objectContaining({ kind: "transport", label: "Answer format" }),
      { kind: "system", text: GUARDRAIL_CALL.systemPrompt },
      { kind: "user", text: guardrailMessage(guardrailInput) },
      { kind: "text", text: answer },
      { kind: "transport", label: "Stop reason", text: "end_turn" },
    ]);
  });

  it("hands over a refused answer with its details", async () => {
    const { result, transcripts } = await transcriptsOf(errors.messages.refusal);
    expect(result.ok).toBe(false);
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]?.entries.at(-1)).toMatchObject({
      label: "Stop reason",
      text: expect.stringMatching(/^refusal\n[\s\S]*"category": "cyber"/),
    });
  });

  it("ends with the error when the request failed", async () => {
    const { result, transcripts } = await transcriptsOf(errors.http.rateLimited);
    expect(result.ok).toBe(false);
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]?.entries.at(-1)).toMatchObject({ kind: "transport", label: "Error" });
  });
});
