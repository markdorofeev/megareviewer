import { describe, expect, it } from "vitest";
import type { FixAnswer, Transcript } from "../../../domain/review/index.ts";
import type { CheckedThread, FixChecker, FixCheckInput } from "../../ports/index.ts";

export interface FixCheckerContractSetup {
  /** A checker whose model answers `answer`. */
  readonly answering: (answer: FixAnswer) => FixChecker;
  /** A checker whose model fails. */
  readonly failing: () => FixChecker;
}

export const FIX_CHECK_CONTRACT_INPUT: FixCheckInput = {
  pullRequest: { title: "Refuse empty charges", description: "Fixes the review's comment." },
  hunks: [],
  files: [{ path: "src/charge.ts", content: "export const charge = () => 1;\n", leftOut: null }],
};

export const FIX_CHECK_CONTRACT_THREAD: CheckedThread = {
  path: "src/charge.ts",
  side: "new",
  lines: { start: 1, end: 1 },
  linesThen: ["export const charge = () => 0;"],
  comments: [{ author: "reviewer", reviewer: true, body: "Should this be 1?" }],
};

const ANSWER: FixAnswer = {
  verdict: "addressed",
  reason: "It returns 1 now.",
  lines: [{ path: "src/charge.ts", side: "new", startLine: 1, line: 1 }],
};

export const describeFixCheckerContract = (name: string, setup: FixCheckerContractSetup): void => {
  describe(`FixChecker contract: ${name}`, () => {
    it("answers the model's verdict, reason and lines, with its usage and transcript", async () => {
      const transcripts: Transcript[] = [];
      const checked = await setup
        .answering(ANSWER)
        .check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD, {
          onTranscript: (transcript) => transcripts.push(transcript),
        });
      if (!checked.ok) throw new Error(checked.error.message);
      expect(checked.value.answer).toEqual(ANSWER);
      expect(checked.value.usage.outputTokens).toBeGreaterThanOrEqual(0);
      expect(transcripts).toHaveLength(1);
    });

    it("fits a small input with its thread", () => {
      expect(
        setup.answering(ANSWER).fits(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD),
      ).toBe(true);
    });

    it("answers a failure as a model error", async () => {
      const checked = await setup
        .failing()
        .check(FIX_CHECK_CONTRACT_INPUT, FIX_CHECK_CONTRACT_THREAD);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.error.message.length).toBeGreaterThan(0);
    });
  });
};
