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
import { FIX_CHECK_SYSTEM_PROMPT, fixCheckPrefix } from "../shared/prompts/fix-check.ts";
import {
  createFakeOpencodeClient,
  recorded,
  sessionWith,
} from "./fixtures/fake-opencode-client.ts";
import { DEFAULT_CONTEXT_TOKENS, opencodeFixCheckWindow } from "./opencode-analysis-model.ts";
import { createOpencodeOneCall } from "./opencode-one-call.ts";
import { FIX_CHECK_AGENT, opencodeConfig, sharedEntries } from "./opencode-request.ts";

const ANSWER: FixAnswer = {
  verdict: "explained",
  reason: "The author says the queue spaces the attempts, and nothing changed.",
  lines: [],
};

/** Synthetic: the recorded intent session, its answer's text replaced. */
const saying = (answer: unknown) =>
  sessionWith("intent", (messages) =>
    messages.map((message) =>
      message.type === "assistant"
        ? { ...message, content: [{ type: "text", text: JSON.stringify(answer) }] }
        : message,
    ),
  );

const checkerWith = (session: unknown = saying(ANSWER)) => {
  const fake = createFakeOpencodeClient(() => session);
  const checker = fixCheckerOn(
    createOpencodeOneCall({
      client: fake.client,
      providerID: "anthropic",
      model: "claude-haiku-5-5",
      variants: ["none", "low", "medium", "high"],
      priced: true,
      logger: new RecordingLogger(),
    }),
    opencodeFixCheckWindow(200_000),
  );
  return { checker, calls: fake.calls };
};

describeFixCheckerContract("opencode", {
  answering: (answer) => checkerWith(saying(answer)).checker,
  failing: () => checkerWith(recorded("provider-error")).checker,
});

describe("the fix check through opencode", () => {
  it("runs a session as its own agent, the shared input as entries, the thread as the prompt", async () => {
    const { checker, calls } = checkerWith();
    const result = await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD);
    expect(result.ok ? result.value.answer : null).toEqual(ANSWER);
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/session",
      body: { agent: FIX_CHECK_AGENT, model: { variant: "low" } },
    });
    const entries = calls.filter((call) => call.path.includes("/instructions/entries/"));
    expect(entries.map((call) => [call.path.split("/").at(-1), call.body])).toEqual(
      sharedEntries(fixCheckPrefix(FIX_CHECK_CONTRACT_INPUT)).map((entry) => [
        entry.key,
        { value: entry.value },
      ]),
    );
    const prompt = calls.find((call) => call.path.endsWith("/prompt"))?.body;
    const text =
      typeof prompt === "object" && prompt !== null && "text" in prompt ? String(prompt.text) : "";
    expect(text.startsWith('<thread file="src/charge.ts"')).toBe(true);
    expect(text.endsWith(JSON.stringify(FIX_CHECK_ANSWER_FORMAT.schema))).toBe(true);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("is an agent of the server's config with the check's instructions, denied every tool", () => {
    expect(opencodeConfig().agents).toMatchObject({
      [FIX_CHECK_AGENT]: {
        mode: "primary",
        hidden: true,
        system: FIX_CHECK_SYSTEM_PROMPT,
        permissions: [{ action: "*", resource: "*", effect: "deny" }],
      },
    });
  });

  it("names its entries apart from a pass's PR", () => {
    expect(sharedEntries("<pull_request>…</pull_request>").map((entry) => entry.key)).toEqual([
      "shared-00",
    ]);
  });
});

describe("the fix check's size through opencode", () => {
  const window = opencodeFixCheckWindow(200_000);
  const tokensOf = (chars: number) => fixCheckTokens(window, inputOfChars(chars), SIZED_THREAD);

  it("takes the model's context less the room its passes leave for the answer", () => {
    expect(window.maxInputTokens).toBe(200_000 - 32_000);
    expect(opencodeFixCheckWindow(null).maxInputTokens).toBe(DEFAULT_CONTEXT_TOKENS - 32_000);
  });

  it("doesn't hold the largest recorded real rounds in a 200k context", () => {
    const checker = fixCheckerOn(async () => {
      throw new Error("not called");
    }, window);
    expect(checker.fits(inputOfChars(RECORDED_FIX_CHECKS.realPrsLargest.chars), SIZED_THREAD)).toBe(
      false,
    );
    expect(
      checker.fits(inputOfChars(RECORDED_FIX_CHECKS.reviewerSignalsLargest.chars), SIZED_THREAD),
    ).toBe(false);
    expect(tokensOf(RECORDED_FIX_CHECKS.realPrsLargest.chars)).toBeGreaterThanOrEqual(
      RECORDED_FIX_CHECKS.realPrsLargest.tokens,
    );
  });
});
