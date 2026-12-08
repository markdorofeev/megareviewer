import { describe, expect, it } from "vitest";
import type { ClarifiedPoint } from "../../../application/ports/index.ts";
import { RecordingLogger, smallFeatureInput } from "../../../application/testing/index.ts";
import type { Transcript } from "../../../domain/review/index.ts";
import { withHarness } from "../shared/fixtures/guidance.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import { createClaudeCodeClarifier } from "./claude-code-clarifier.ts";
import {
  claudeCodeRequest,
  passCall,
  STREAMED_ANSWER_ENV,
  structuredCallRequest,
} from "./claude-code-request.ts";
import { createFakeRunClaude, recordedLines } from "./fixtures/fake-run-claude.ts";

const point: ClarifiedPoint = {
  kind: "finding",
  title: "Raises the rate limit tenfold",
  explanation: "`perMinute` goes from 60 to 600.",
  type: "contract",
  severity: "major",
  path: "config/app.yaml",
  side: "new",
  startLine: 13,
  line: 13,
  suggestion: null,
  mismatch: null,
};

const recorded = recordedLines("clarification");
const answerOf = (lines: readonly string[]): string => {
  const result = JSON.parse(lines.find((line) => line.startsWith('{"type":"result"')) ?? "{}");
  return result.structured_output.answer.answer;
};

const clarifierWith = (lines: readonly string[] = recorded) => {
  const fake = createFakeRunClaude(() => lines);
  const clarifier = createClaudeCodeClarifier({
    run: fake.run,
    billing: "plan",
    logger: new RecordingLogger(),
    model: "claude-sonnet-5-5",
    managedMcpServers: null,
  });
  return { clarifier, calls: fake.calls };
};

const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1];

describe("Claude Code clarifier", () => {
  it("answers in the union's variant, the answer streamed as it's written", async () => {
    const { clarifier } = clarifierWith();
    const partials: string[] = [];
    let transcript: Transcript | null = null;
    const result = await clarifier.clarify(
      smallFeatureInput,
      { tour: false, reads: false, search: false },
      point,
      [],
      "Isn't this handled by the caller?",
      {
        onPartial: (text) => partials.push(text),
        onTranscript: (kept) => {
          transcript = kept;
        },
      },
    );
    if (!result.ok) throw new Error(result.error.message);
    const answer = answerOf(recorded);
    expect(result.value.answer).toBe(answer);
    expect(result.value.usage).toMatchObject({
      cacheReadTokens: 5_816,
      cacheWriteTokens: 1_045,
      billing: "plan",
    });
    expect(partials.length).toBeGreaterThan(10);
    for (const [index, text] of partials.entries()) {
      expect(answer.startsWith(text)).toBe(true);
      expect(text.startsWith(partials[index - 1] ?? "")).toBe(true);
    }
    expect(partials.at(-1)).toBe(answer);
    expect(transcript).not.toBeNull();
  });

  it.each([
    ["without the tour or the reader", false, false, false],
    ["with the tour", true, false, false],
    ["with the reader", false, true, false],
    ["on a run that could search", true, false, true],
  ])(
    "sends the passes' prefix byte for byte %s, the message alone its own",
    async (_, tour, reads, search) => {
      const input = reads ? withHarness(smallFeatureInput) : smallFeatureInput;
      const { clarifier, calls } = clarifierWith();
      await clarifier.clarify(input, { tour, reads, search }, point, [], "Why?");
      const [call] = calls;
      const intent = structuredCallRequest(
        passCall(
          "intent",
          renderInput(input),
          passMessage("intent", undefined, input),
          "claude-sonnet-5-5",
          undefined,
          tour,
          input.harness?.contents ?? null,
          false,
          search,
        ),
      );
      // The intent pass runs at medium, as a question does: every argument is the same.
      expect(call?.args).toEqual(intent.args);
      expect(call?.options.files).toEqual(intent.files);
      expect(call?.options.workDir).toBe(intent.workDir);
      expect(call?.options.env?.("/work")).toEqual(STREAMED_ANSWER_ENV);
      expect(call?.options.stdin).toMatch(/^Task: clarification\./);
      expect(flag(call?.args ?? [], "--effort")).toBe("medium");
    },
  );

  it("leaves the reader out when the run had none, even with a harness in the input", async () => {
    const { clarifier, calls } = clarifierWith();
    await clarifier.clarify(
      withHarness(smallFeatureInput),
      { tour: false, reads: false, search: false },
      point,
      [],
      "?",
    );
    expect(flag(calls[0]?.args ?? [], "--tools")).toBe("");
  });

  it("fails an answer that isn't a clarification", async () => {
    const intentLines = recordedLines("intent");
    const { clarifier } = clarifierWith(intentLines);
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
