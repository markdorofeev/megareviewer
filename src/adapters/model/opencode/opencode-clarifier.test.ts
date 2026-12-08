import { describe, expect, it } from "vitest";
import type { ClarifiedPoint } from "../../../application/ports/index.ts";
import { RecordingLogger, smallFeatureInput } from "../../../application/testing/index.ts";
import { withHarness } from "../shared/fixtures/guidance.ts";
import {
  createFakeOpencodeClient,
  type FakeCall,
  recorded,
  sessionWith,
} from "./fixtures/fake-opencode-client.ts";
import { createOpencodeAnalysisModel, createOpencodeClarifier } from "./opencode-analysis-model.ts";

const ANSWER = "No: `checkout()` calls `renderReceipt` without the guard.";

/** The recorded intent session, its answer the clarification's text. */
const answered = sessionWith("intent", (messages) =>
  messages.map((message) =>
    message.type === "assistant"
      ? { ...message, content: [{ type: "text", text: ANSWER }] }
      : message,
  ),
);

const point: ClarifiedPoint = {
  kind: "mismatch",
  mismatchKind: "unrequested",
  description: "The rate limit is raised.",
  paths: ["config/app.yaml"],
};

const setUp = (answer: unknown = answered) => {
  const fake = createFakeOpencodeClient((pass) => (pass === null ? answer : recorded(pass)));
  const options = {
    client: fake.client,
    providerID: "anthropic",
    model: "claude-haiku-5-5",
    variants: ["none", "low", "medium", "high"],
    priced: true,
    logger: new RecordingLogger(),
  };
  return {
    clarifier: createOpencodeClarifier(options),
    model: createOpencodeAnalysisModel({ ...options, contextTokens: 1_000_000 }),
    calls: fake.calls,
  };
};

const bodiesOf = (calls: readonly FakeCall[], session: string) =>
  calls.filter((call) => call.path.includes(session) && call.method === "PUT").map((c) => c.body);

describe("opencode clarifier", () => {
  it("answers in text, and deletes its session once read", async () => {
    const { clarifier, calls } = setUp();
    const result = await clarifier.clarify(
      smallFeatureInput,
      { tour: false, reads: false, search: false },
      point,
      [],
      "Was it asked for?",
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.answer).toBe(ANSWER);
    expect(result.value.usage.billing).toBe("api");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/api/session/ses_fake1" });
  });

  it.each([
    ["without the reader", false],
    ["with the reader", true],
  ])("runs as the passes' agent with their entries, %s, the prompt its own", async (_, reads) => {
    const input = reads ? withHarness(smallFeatureInput) : smallFeatureInput;
    const { clarifier, model, calls } = setUp();
    await model.intent(input);
    await clarifier.clarify(input, { tour: false, reads, search: false }, point, [], "Why?");
    const created = calls.filter((call) => call.method === "POST" && call.path === "/api/session");
    const [intentSession, questionSession] = created.map((call) => call.body) as Record<
      string,
      unknown
    >[];
    // The intent's effort is medium, as a question's is, and its harness's directory the same.
    expect(questionSession).toEqual(intentSession);
    expect("permissions" in (questionSession ?? {})).toBe(reads);
    expect(bodiesOf(calls, "ses_fake2")).toEqual(bodiesOf(calls, "ses_fake1"));
    const prompt = calls.find((call) => call.path === "/api/session/ses_fake2/prompt")?.body as {
      text: string;
    };
    expect(prompt.text).toMatch(/^Task: clarification\./);
    expect(prompt.text).not.toContain("JSON schema");
  });

  it("fails a turn that ends without an answer", async () => {
    const empty = sessionWith("intent", (messages) =>
      messages.map((message) =>
        message.type === "assistant"
          ? { ...message, content: [{ type: "text", text: " " }] }
          : message,
      ),
    );
    const { clarifier } = setUp(empty);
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
