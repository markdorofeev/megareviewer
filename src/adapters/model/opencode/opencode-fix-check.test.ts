import { describe, expect, it } from "vitest";
import {
  describeFixCheckerContract,
  FIX_CHECK_CONTRACT_INPUT,
  FIX_CHECK_CONTRACT_THREAD,
  RecordingLogger,
} from "../../../application/testing/index.ts";
import type { FixAnswer } from "../../../domain/review/index.ts";
import { FIX_CHECK_ANSWER_FORMAT, fixCheckerOn } from "../shared/fix-check-call.ts";
import { FIX_CHECK_SYSTEM_PROMPT, fixCheckPrefix } from "../shared/prompts/fix-check.ts";
import {
  createFakeOpencodeClient,
  recorded,
  sessionWith,
} from "./fixtures/fake-opencode-client.ts";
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
