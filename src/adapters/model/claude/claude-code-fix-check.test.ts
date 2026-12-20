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
import { claudeCodeFixCheckWindow } from "./claude-code-analysis-model.ts";
import { createClaudeCodeOneCall } from "./claude-code-one-call.ts";
import { SYSTEM_PROMPT_FILE } from "./claude-code-request.ts";
import { createFakeRunClaude, recordedLines, syntheticLines } from "./fixtures/fake-run-claude.ts";
import { claudeModel } from "./models.ts";

const recorded = recordedLines("fix-check");

/** The recorded call, answering `answer` instead. */
const answering = (answer: FixAnswer): string[] =>
  recorded.map((line) => {
    const event = JSON.parse(line);
    if (event.type !== "result") return line;
    return JSON.stringify({ ...event, result: JSON.stringify(answer), structured_output: answer });
  });

const checkerWith = (lines: readonly string[] = recorded) => {
  const fake = createFakeRunClaude(() => lines);
  const logger = new RecordingLogger();
  const checker = fixCheckerOn(
    createClaudeCodeOneCall({
      run: fake.run,
      billing: "plan",
      model: "claude-sonnet-5-5",
      logger,
      managedMcpServers: null,
    }),
    claudeCodeFixCheckWindow("claude-sonnet-5-5"),
  );
  return { checker, calls: fake.calls, logger };
};

const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1];

describeFixCheckerContract("Claude Code", {
  answering: (answer) => checkerWith(answering(answer)).checker,
  failing: () => checkerWith(syntheticLines("overloaded")).checker,
});

describe("the fix check through Claude Code", () => {
  it("answers the recorded verdict, with what it used on the plan", async () => {
    const result = await checkerWith().checker.check(
      FIX_CHECK_CONTRACT_INPUT,
      FIX_CHECK_CONTRACT_THREAD,
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.answer).toMatchObject({
      verdict: "addressed",
      lines: [{ path: "src/billing/charge.ts", side: "new", startLine: 10, line: 12 }],
    });
    expect(result.value.usage).toMatchObject({
      cacheWriteTokens: 3307,
      outputTokens: 178,
      billing: "plan",
    });
  });

  it("runs one locked-down call at low effort, the shared input after its instructions", async () => {
    const { checker, calls } = checkerWith();
    let answering = 0;
    await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD, {
      onAnswering: () => {
        answering += 1;
      },
    });
    const args = calls[0]?.args ?? [];
    expect(flag(args, "--model")).toBe("claude-sonnet-5-5");
    expect(flag(args, "--effort")).toBe("low");
    expect(flag(args, "--tools")).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(JSON.parse(flag(args, "--json-schema") ?? "")).toEqual(FIX_CHECK_ANSWER_FORMAT.schema);
    expect(calls[0]?.options.files?.[SYSTEM_PROMPT_FILE]).toBe(
      `${FIX_CHECK_SYSTEM_PROMPT}\n\n${fixCheckPrefix(FIX_CHECK_CONTRACT_INPUT)}`,
    );
    expect(calls[0]?.options.stdin).toBe(fixCheckMessage(FIX_CHECK_CONTRACT_THREAD));
    expect(answering).toBe(1);
  });

  it("sends two threads of a round the same system prompt and schema, byte for byte", async () => {
    const { checker, calls } = checkerWith();
    await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD);
    await checker.check(FIX_CHECK_CONTRACT_INPUT, {
      ...FIX_CHECK_CONTRACT_THREAD,
      lines: { start: 9, end: 9 },
    });
    const [first, second] = calls;
    expect(second?.options.files).toEqual(first?.options.files);
    expect(second?.args).toEqual(first?.args);
    expect(second?.options.stdin).not.toEqual(first?.options.stdin);
  });

  it("fails an answer outside the schema as invalid output", async () => {
    const result = await checkerWith(recordedLines("intent")).checker.check(
      FIX_CHECK_CONTRACT_INPUT,
      FIX_CHECK_CONTRACT_THREAD,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: "invalid-output" } });
  });

  it("says the input is too long in its own words, and logs the failure", async () => {
    const { checker, logger } = checkerWith(syntheticLines("prompt-too-long"));
    const result = await checker.check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD);
    if (result.ok) throw new Error("expected the call to fail");
    expect(result.error.kind).toBe("too-large");
    expect(result.error.message).toMatch(/changes since your review/);
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ level: "warn", message: "The fix check failed" }),
    );
  });
});

describe("the fix check's size through Claude Code", () => {
  const window = claudeCodeFixCheckWindow("claude-sonnet-5-5");
  const tokensOf = (chars: number) => fixCheckTokens(window, inputOfChars(chars), SIZED_THREAD);

  it("takes the model's input limit, as its passes do", () => {
    expect(window.maxInputTokens).toBe(claudeModel("claude-sonnet-5-5")?.maxInputTokens);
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

  it("holds none of them in a 200k window, which the character budget let through", () => {
    expect(tokensOf(RECORDED_FIX_CHECKS.realPrsLargest.chars)).toBeGreaterThan(200_000);
    expect(tokensOf(RECORDED_FIX_CHECKS.reviewerSignalsLargest.chars)).toBeGreaterThan(200_000);
  });

  it("doesn't hold the round of 10,000 changed lines, 443k tokens measured", () => {
    const checker = fixCheckerOn(async () => {
      throw new Error("not called");
    }, window);
    expect(checker.fits(inputOfChars(RECORDED_FIX_CHECKS.scaleTenK.chars), SIZED_THREAD)).toBe(
      false,
    );
    expect(checker.fits(inputOfChars(RECORDED_FIX_CHECKS.scaleUnder.chars), SIZED_THREAD)).toBe(
      true,
    );
  });
});
