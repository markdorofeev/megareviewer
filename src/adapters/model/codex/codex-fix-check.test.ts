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
import {
  codexFixCheckWindow,
  DEFAULT_CONTEXT_WINDOW,
  estimateTokens,
} from "./codex-analysis-model.ts";
import { createCodexOneCall } from "./codex-one-call.ts";
import { INSTRUCTIONS_FILE, SCHEMA_FILE } from "./codex-request.ts";
import { createFakeRunCodex, recordedLines, syntheticLines } from "./fixtures/fake-run-codex.ts";

const ANSWER: FixAnswer = {
  verdict: "not-addressed",
  reason: "Still returns 0 on line 1.",
  lines: [{ path: "src/charge.ts", side: "new", startLine: 1, line: 1 }],
};

/** Synthetic: the recorded intent session, its last message saying `answer`. */
const saying = (answer: unknown): string[] =>
  recordedLines("intent").map((line) =>
    line.includes("agent_message")
      ? JSON.stringify({
          type: "item.completed",
          item: { id: "item_1", type: "agent_message", text: JSON.stringify(answer) },
        })
      : line,
  );

const checkerWith = (lines: readonly string[] = saying(ANSWER)) => {
  const fake = createFakeRunCodex(() => lines);
  const checker = fixCheckerOn(
    createCodexOneCall({
      run: fake.run,
      billing: "plan",
      model: "gpt-6-luna",
      efforts: ["low", "medium", "high"],
      logger: new RecordingLogger(),
    }),
    codexFixCheckWindow(272_000),
  );
  return { checker, calls: fake.calls };
};

const valueAfter = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

describeFixCheckerContract("Codex", {
  answering: (answer) => checkerWith(saying(answer)).checker,
  failing: () => checkerWith(syntheticLines("usage-limit")).checker,
});

describe("the fix check through Codex", () => {
  it("runs one locked-down exec: its instructions and schema, the shared input then the thread on stdin", async () => {
    const { checker, calls } = checkerWith();
    let answering = 0;
    const result = await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD, {
      onAnswering: () => {
        answering += 1;
      },
    });
    expect(result.ok ? result.value.answer : null).toEqual(ANSWER);
    // A new thread is a new cache key: the round's other calls have nothing to wait for.
    expect(answering).toBe(1);
    expect(calls[0]?.options.files).toEqual({
      [INSTRUCTIONS_FILE]: FIX_CHECK_SYSTEM_PROMPT,
      [SCHEMA_FILE]: JSON.stringify(FIX_CHECK_ANSWER_FORMAT.schema),
    });
    expect(calls[0]?.options.stdin).toBe(
      `${fixCheckPrefix(FIX_CHECK_CONTRACT_INPUT)}\n\n${fixCheckMessage(FIX_CHECK_CONTRACT_THREAD)}`,
    );
    expect(valueAfter(calls[0]?.args ?? [], "--model")).toBe("gpt-6-luna");
  });

  it("fails an answer outside the schema as invalid output", async () => {
    const result = await checkerWith(saying({ verdict: "maybe" })).checker.check(
      FIX_CHECK_CONTRACT_INPUT,
      FIX_CHECK_CONTRACT_THREAD,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: "invalid-output" } });
  });
});

describe("the fix check's size through Codex", () => {
  const window = codexFixCheckWindow(400_000);

  it("takes the catalog's window less the room its passes leave for the answer", () => {
    expect(window.maxInputTokens).toBe(400_000 - 32_000);
    expect(codexFixCheckWindow(null).maxInputTokens).toBe(DEFAULT_CONTEXT_WINDOW - 32_000);
  });

  it("counts a prompt as its passes do", () => {
    const input = inputOfChars(RECORDED_FIX_CHECKS.realPrsLargest.chars);
    expect(fixCheckTokens(window, input, SIZED_THREAD)).toBe(
      estimateTokens(
        FIX_CHECK_SYSTEM_PROMPT + fixCheckPrefix(input) + fixCheckMessage(SIZED_THREAD),
      ),
    );
  });

  it("holds the largest recorded real round in the default window, and not the round of 10,000 lines", () => {
    const checker = codexFixCheckWindow(null);
    expect(
      fixCheckTokens(checker, inputOfChars(RECORDED_FIX_CHECKS.realPrsLargest.chars), SIZED_THREAD),
    ).toBeLessThanOrEqual(checker.maxInputTokens);
    expect(
      fixCheckTokens(checker, inputOfChars(RECORDED_FIX_CHECKS.scaleTenK.chars), SIZED_THREAD),
    ).toBeGreaterThan(checker.maxInputTokens);
  });
});
