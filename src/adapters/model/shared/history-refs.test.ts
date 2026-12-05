import { describe, expect, it } from "vitest";
import { HunkId } from "../../../domain/diff/index.ts";
import type { InputLineHistory } from "../../../domain/history/index.ts";
import { citedCommits, givesHistory } from "./history-refs.ts";
import {
  HistoryReviewPassAnswer,
  PASS_ANSWER_FORMAT,
  passAnswerFormat,
  TOUR_PASS_ANSWER_FORMAT,
} from "./output-schema.ts";
import { passSchema, passText } from "./prompted-answer.ts";
import { passMessage } from "./prompts/passes.ts";
import { SYSTEM_PROMPT, systemPrompt } from "./prompts/system.ts";

const sha = (digit: string) => digit.repeat(40);
const hunkId = HunkId.parse("h_0000000000000001");
const given: InputLineHistory = {
  given: true,
  bytes: 100,
  block: {
    pastChanges: [sha("a"), sha("b")].map((commit) => ({
      commit,
      merged: "2025-03",
      pullRequest: null,
      tickets: [],
      summary: "Retry",
    })),
    hunks: [],
    rangesCut: 0,
    pastChangesCut: 0,
  },
};
const finding = (history?: readonly string[]) => ({
  title: "Undoes the double-charge fix",
  explanation: "",
  lines: { hunkId, side: "old" as const, startLine: 40, line: 41 },
  type: "logic" as const,
  severity: "major" as const,
  suggestion: null,
  guidance: null,
  ...(history === undefined ? {} : { history }),
});

describe("citedCommits", () => {
  it("turns each ref into its commit, and keeps one the block didn't have as written", () => {
    expect(citedCommits([finding(["h2", " h1 ", "h7"])], given)[0]?.history).toEqual([
      sha("b"),
      sha("a"),
      "h7",
    ]);
    expect(citedCommits([finding()], given)[0]).not.toHaveProperty("history");
  });

  it("drops what a run given no history cites", () => {
    for (const history of [null, { given: false, why: "not-in" } as const]) {
      expect(citedCommits([finding(["h1"])], history)[0]).not.toHaveProperty("history");
    }
    expect(givesHistory({ lineHistory: given })).toBe(true);
    expect(givesHistory({ lineHistory: null })).toBe(false);
  });
});

describe("a run given line history", () => {
  it("has the system prompt's line on it after the callers' line, and one without has none", () => {
    expect(systemPrompt(false)).toBe(SYSTEM_PROMPT);
    const withHistory = systemPrompt(true);
    expect(withHistory).toContain(
      "no hunk holds it.\n- <line_history>, when it's there, says why the lines a hunk removes",
    );
    expect(withHistory).toContain("History alone is never a finding");
  });

  it("asks each finding for its citations, and a run without history is asked as before", () => {
    expect(passAnswerFormat(false, false)).toBe(PASS_ANSWER_FORMAT);
    expect(passAnswerFormat(true, false)).toBe(TOUR_PASS_ANSWER_FORMAT);
    expect(JSON.stringify(PASS_ANSWER_FORMAT)).not.toContain('"history"');
    for (const tour of [false, true]) {
      const json = JSON.stringify(passAnswerFormat(tour, true).schema);
      expect(json).toContain('"history":{"type":"array","items":{"type":"string"}}');
    }
    expect(JSON.stringify(passSchema("findings", true))).toContain('"history"');
    expect(passText("findings", "Task", true)).toContain('"history"');
    expect(passText("findings", "Task")).not.toContain('"history"');
    expect(
      HistoryReviewPassAnswer.safeParse({ answer: { pass: "findings", findings: [finding([])] } })
        .success,
    ).toBe(true);
  });

  it("tells the findings task what history is for, and no other task", () => {
    const input = { guidance: { preferences: [], guidelines: [] }, harness: null };
    expect(passMessage("findings", undefined, { ...input, lineHistory: given })).toContain(
      '- history: the refs ("h1")',
    );
    expect(passMessage("intent", undefined, { ...input, lineHistory: given })).not.toContain(
      "- history:",
    );
    expect(passMessage("findings", undefined, { ...input, lineHistory: null })).toBe(
      passMessage("findings", undefined, input),
    );
  });
});
