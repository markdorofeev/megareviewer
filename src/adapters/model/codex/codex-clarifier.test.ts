import { describe, expect, it } from "vitest";
import type { ClarifiedPoint } from "../../../application/ports/index.ts";
import { RecordingLogger, smallFeatureInput } from "../../../application/testing/index.ts";
import type { Transcript } from "../../../domain/review/index.ts";
import { createCodexClarifier } from "./codex-analysis-model.ts";
import { SCHEMA_FILE } from "./codex-request.ts";
import { createFakeRunCodex, recordedLines } from "./fixtures/fake-run-codex.ts";

const ANSWER = "No: `checkout()` calls `renderReceipt` without the guard.";

/** The recorded intent run, its answer a clarification's. */
const answering = (answer: unknown): string[] =>
  recordedLines("intent").map((line) => {
    const event = JSON.parse(line);
    if (event.item?.type !== "agent_message") return line;
    return JSON.stringify({ ...event, item: { ...event.item, text: JSON.stringify(answer) } });
  });

const point: ClarifiedPoint = {
  kind: "mismatch",
  mismatchKind: "unrequested",
  description: "The rate limit is raised.",
  paths: ["config/app.yaml"],
};

const setUp = (lines: readonly string[]) => {
  const fake = createFakeRunCodex(() => lines);
  return {
    clarifier: createCodexClarifier({
      run: fake.run,
      billing: "plan",
      model: "gpt-6-luna",
      logger: new RecordingLogger(),
    }),
    calls: fake.calls,
  };
};

describe("Codex clarifier", () => {
  it("answers in the union's variant, in one ephemeral exec with the union as its schema", async () => {
    const { clarifier, calls } = setUp(
      answering({ answer: { pass: "clarification", answer: ANSWER } }),
    );
    let transcript: Transcript | null = null;
    const result = await clarifier.clarify(
      smallFeatureInput,
      { tour: true, reads: false, search: false },
      point,
      [],
      "Was it asked for?",
      {
        onTranscript: (kept) => {
          transcript = kept;
        },
      },
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.answer).toBe(ANSWER);
    expect(result.value.usage.billing).toBe("plan");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toContain("--ephemeral");
    expect(calls[0]?.options.stdin).toMatch(/^Task: clarification\./);
    expect(calls[0]?.options.files?.[SCHEMA_FILE]).toContain('"steps"');
    expect(transcript).not.toBeNull();
  });

  it("fails an answer to another task", async () => {
    const { clarifier } = setUp(recordedLines("intent"));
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
