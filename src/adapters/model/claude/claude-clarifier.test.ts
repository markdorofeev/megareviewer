import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { ClarifiedPoint } from "../../../application/ports/index.ts";
import { RecordingLogger, smallFeatureInput } from "../../../application/testing/index.ts";
import { withHarness } from "../shared/fixtures/guidance.ts";
import { createClaudeAnalysisModel, createClaudeClarifier } from "./claude-analysis-model.ts";
import { createAnthropicFetch, type FixtureMessage } from "./fixtures/anthropic-fetch.ts";
import smallFeature from "./fixtures/small-feature.synthetic.json" with { type: "json" };

const ANSWER = "No: `checkout()` calls `renderReceipt` without the guard, at line 14 of orders.ts.";

/** The intent pass's message, its answer the clarification's text, and its PR read from cache. */
const answered: FixtureMessage = {
  ...smallFeature.passes.intent,
  content: [{ type: "text", text: ANSWER }],
  usage: {
    ...smallFeature.passes.intent.usage,
    input_tokens: 240,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 6_012,
    output_tokens: 60,
  },
};

const point: ClarifiedPoint = {
  kind: "mismatch",
  mismatchKind: "unrequested",
  description: "The rate limit is raised.",
  paths: ["config/app.yaml"],
};

const setUp = (clarification: FixtureMessage = answered) => {
  const { fetch, requests } = createAnthropicFetch({
    passes: { intent: smallFeature.passes.intent },
    clarification,
    countTokens: { input_tokens: 6_000 },
  });
  const client = new Anthropic({ apiKey: "test-key", fetch, maxRetries: 0 });
  const options = { client, logger: new RecordingLogger(), model: "claude-haiku-5-5" };
  return {
    clarifier: createClaudeClarifier(options),
    model: createClaudeAnalysisModel(options),
    requests,
  };
};

describe("Claude API clarifier", () => {
  it("answers in text, streamed as it's written, with the API's usage", async () => {
    const { clarifier } = setUp();
    const partials: string[] = [];
    const result = await clarifier.clarify(
      smallFeatureInput,
      { tour: false, reads: false, search: false },
      point,
      [],
      "Was it asked for?",
      { onPartial: (text) => partials.push(text) },
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.answer).toBe(ANSWER);
    expect(result.value.usage).toMatchObject({ cacheReadTokens: 6_012, billing: "api" });
    expect(partials.at(-1)).toBe(ANSWER);
    expect(partials.length).toBeGreaterThan(1);
  });

  it.each([
    ["without the reader", false],
    ["with the reader", true],
  ])("sends the passes' request up to the task, byte for byte, %s", async (_, reads) => {
    const input = reads ? withHarness(smallFeatureInput) : smallFeatureInput;
    const { clarifier, model, requests } = setUp();
    await model.intent(input);
    await clarifier.clarify(input, { tour: false, reads, search: false }, point, [], "Why?");
    const [intent, question] = requests.map(({ body }) => body);
    const { messages: intentMessages, ...intentRest } = intent ?? { messages: [] };
    const { messages: questionMessages, ...questionRest } = question ?? { messages: [] };
    expect(questionRest).toEqual(intentRest);
    // The PR message with its breakpoint and the effort's message; the intent runs at medium too.
    expect(questionMessages.slice(0, -1)).toEqual(intentMessages.slice(0, -1));
    const task = questionMessages.at(-1)?.content[0]?.text ?? "";
    expect(task).toMatch(/^Task: clarification\./);
    expect(task).not.toContain("JSON schema");
    expect("tools" in (question ?? {})).toBe(reads);
  });

  it("fails an empty answer", async () => {
    const { clarifier } = setUp({ ...answered, content: [{ type: "text", text: "  " }] });
    const result = await clarifier.clarify(
      smallFeatureInput,
      { tour: false, reads: false, search: false },
      point,
      [],
      "?",
    );
    expect(result.ok).toBe(false);
  });
});
