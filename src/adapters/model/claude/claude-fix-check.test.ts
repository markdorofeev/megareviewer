import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import {
  describeFixCheckerContract,
  FIX_CHECK_CONTRACT_INPUT,
  FIX_CHECK_CONTRACT_THREAD,
  RecordingLogger,
} from "../../../application/testing/index.ts";
import type { FixAnswer } from "../../../domain/review/index.ts";
import { FIX_CHECK_ANSWER_FORMAT, fixCheckerOn, fixCheckTokens } from "../shared/fix-check-call.ts";
import {
  inputOfChars,
  RECORDED_FIX_CHECKS,
  SIZED_THREAD,
} from "../shared/fixtures/fix-check-sizes.ts";
import {
  FIX_CHECK_SYSTEM_PROMPT,
  fixCheckMessage,
  fixCheckPrefix,
} from "../shared/prompts/fix-check.ts";
import { claudeFixCheckWindow, createClaudeOneCall } from "./claude-one-call.ts";
import {
  createAnthropicFetch,
  type FixtureAnswer,
  type FixtureMessage,
} from "./fixtures/anthropic-fetch.ts";
import errors from "./fixtures/errors.synthetic.json" with { type: "json" };
import smallFeature from "./fixtures/small-feature.synthetic.json" with { type: "json" };
import { apiLimits } from "./request.ts";

const ANSWER: FixAnswer = {
  verdict: "partly",
  reason: "Checks the amount, not the currency.",
  lines: [{ path: "src/charge.ts", side: "new", startLine: 1, line: 1 }],
};

/** Synthetic, as the passes' are: a final message in the API's shape, saying `answer`. */
const saying = (answer: unknown): FixtureMessage => ({
  ...smallFeature.passes.intent,
  id: "msg_synthetic_fix_check",
  content: smallFeature.passes.intent.content.map((block) =>
    block.type === "text" ? { ...block, text: JSON.stringify(answer) } : block,
  ),
});

const checkerWith = (fixCheck: FixtureAnswer = saying(ANSWER)) => {
  const { fetch, requests } = createAnthropicFetch({ fixCheck });
  const client = new Anthropic({ apiKey: "test-key", fetch, maxRetries: 0 });
  const checker = fixCheckerOn(
    createClaudeOneCall({ client, logger: new RecordingLogger(), model: "claude-haiku-5-5" }),
    claudeFixCheckWindow("claude-haiku-5-5"),
  );
  return { checker, requests };
};

describeFixCheckerContract("the Anthropic API", {
  answering: (answer) => checkerWith(saying(answer)).checker,
  failing: () => checkerWith(errors.http.overloaded).checker,
});

describe("the fix check on the Anthropic API", () => {
  it("sends the shared input as a block with a breakpoint before the thread, and its schema", async () => {
    const { checker, requests } = checkerWith();
    let answering = 0;
    const result = await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD, {
      onAnswering: () => {
        answering += 1;
      },
    });
    expect(result.ok ? result.value.answer : null).toEqual(ANSWER);
    expect(answering).toBe(1);
    expect(requests[0]?.body).toMatchObject({
      model: "claude-haiku-5-5",
      system: FIX_CHECK_SYSTEM_PROMPT,
      output_config: { effort: "low", format: FIX_CHECK_ANSWER_FORMAT },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: fixCheckPrefix(FIX_CHECK_CONTRACT_INPUT),
              cache_control: { type: "ephemeral" },
            },
            { type: "text", text: fixCheckMessage(FIX_CHECK_CONTRACT_THREAD) },
          ],
        },
      ],
    });
    expect(requests[0]?.body).not.toHaveProperty("tools");
  });

  it("sends two threads of a round the same request up to the thread", async () => {
    const { checker, requests } = checkerWith();
    await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD);
    await checker.check(FIX_CHECK_CONTRACT_INPUT, { ...FIX_CHECK_CONTRACT_THREAD, lines: null });
    const [first, second] = requests.map((request) => request.body);
    expect(second?.system).toEqual(first?.system);
    expect(second?.messages[0]?.content[0]).toEqual(first?.messages[0]?.content[0]);
    expect(second?.messages[0]?.content[1]).not.toEqual(first?.messages[0]?.content[1]);
  });

  it("fails an answer outside the schema, and a refusal, in the check's words", async () => {
    const invalid = await checkerWith(saying({ verdict: "fine" })).checker.check(
      FIX_CHECK_CONTRACT_INPUT,
      FIX_CHECK_CONTRACT_THREAD,
    );
    expect(invalid).toMatchObject({ ok: false, error: { kind: "invalid-output" } });
    const refused = await checkerWith(errors.messages.refusal).checker.check(
      FIX_CHECK_CONTRACT_INPUT,
      FIX_CHECK_CONTRACT_THREAD,
    );
    expect(refused).toMatchObject({
      ok: false,
      error: { kind: "refusal", message: "The model declined to check the thread." },
    });
  });
});

describe("the fix check's size on the API", () => {
  const window = claudeFixCheckWindow("claude-haiku-5-5");
  const tokensOf = (chars: number) => fixCheckTokens(window, inputOfChars(chars), SIZED_THREAD);

  it("takes the model's API input limit", () => {
    expect(window.maxInputTokens).toBe(apiLimits("claude-haiku-5-5").maxInputTokens);
  });

  it("counts the recorded real rounds at no fewer tokens than Claude did", () => {
    for (const recorded of [
      RECORDED_FIX_CHECKS.realPrsLargest,
      RECORDED_FIX_CHECKS.reviewerSignalsLargest,
    ]) {
      expect(tokensOf(recorded.chars)).toBeGreaterThanOrEqual(recorded.tokens);
      expect(tokensOf(recorded.chars)).toBeLessThanOrEqual(window.maxInputTokens);
    }
  });

  it("counts the densest recorded round, 1.84 characters a token, within 5%", () => {
    const { chars, tokens } = RECORDED_FIX_CHECKS.scaleUnder;
    expect(Math.abs(tokensOf(chars) - tokens) / tokens).toBeLessThan(0.05);
  });
});
