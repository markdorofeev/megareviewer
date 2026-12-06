import { describe, expect, it } from "vitest";
import { parseLog } from "./claude-code-log.ts";
import { recordedLines } from "./fixtures/fake-run-claude.ts";

const timed = (lines: readonly string[]) => lines.map((_, at) => at * 10);

const tool = {
  kind: "tool",
  target: null,
  pattern: null,
  fromLine: null,
  toLine: null,
  reason: null,
} as const;

describe("parseLog", () => {
  it("logs each request with its tokens, and each block in it from its start to its end", () => {
    const lines = recordedLines("refused-partial");
    expect(parseLog(lines, timed(lines), "/work")).toEqual([
      {
        kind: "request",
        at: 20,
        endedAt: 230,
        tokens: { inputTokens: 2, cacheReadTokens: 826, cacheWriteTokens: 363, outputTokens: 171 },
      },
      { kind: "thought", at: 30, ms: 70 },
      {
        ...tool,
        at: 110,
        ms: 90,
        tool: "answer",
        answeredAt: 210,
        outcome: "refused",
        reason: 'It didn\'t match the answer\'s schema: verdict must be one of "yes", "no"',
      },
      {
        kind: "request",
        at: 260,
        endedAt: 570,
        tokens: { inputTokens: 2, cacheReadTokens: 1189, cacheWriteTokens: 241, outputTokens: 123 },
      },
      {
        kind: "wrote",
        at: 270,
        ms: 170,
        text: 'The first attempt was refused because "maybe" isn\'t an allowed verdict. Step 2 applies, so I\'m submitting "no" with note "second".',
      },
      { ...tool, at: 450, ms: 90, tool: "answer", answeredAt: 550, outcome: "done" },
    ]);
  });

  it("logs what each read and search named in the directory, what it gave, and what was refused", () => {
    const lines = recordedLines("reads");
    const tools = parseLog(lines, timed(lines), "/work").filter((entry) => entry.kind === "tool");
    expect(
      tools.map(({ tool, target, pattern, fromLine, toLine, outcome, reason }) => ({
        tool,
        target,
        pattern,
        fromLine,
        toLine,
        outcome,
        reason,
      })),
    ).toEqual(
      [
        { ...tool, tool: "read", target: "harness/CLAUDE.md", outcome: "done" },
        {
          ...tool,
          tool: "read",
          target: "harness/docs/rules.md",
          fromLine: 3,
          toLine: 5,
          outcome: "done",
        },
        { ...tool, tool: "search", target: "harness", pattern: "cents", outcome: "done" },
        {
          ...tool,
          tool: "search",
          target: "harness/docs/plan.md",
          pattern: "Money",
          outcome: "done",
        },
        { ...tool, tool: "search", target: "harness", pattern: "cents", outcome: "done" },
        {
          ...tool,
          tool: "read",
          target: "harness/none.md",
          outcome: "refused",
          reason: "the file doesn't exist",
        },
        { ...tool, tool: "answer", outcome: "done" },
      ].map(({ kind: _, ...rest }) => rest),
    );
  });

  it("logs a search that found nothing", () => {
    const lines = recordedLines("empty-search");
    const outcomes = parseLog(lines, undefined, "/work").flatMap((entry) =>
      entry.kind === "tool" ? [`${entry.tool}: ${entry.outcome}`] : [],
    );
    expect(outcomes).toEqual(["search: nothing", "search: nothing", "answer: done"]);
  });

  it("puts every entry at 0 for a stream read without times", () => {
    const log = parseLog(recordedLines("refused-partial"), undefined, "/work");
    expect(log.every((entry) => entry.at === 0)).toBe(true);
  });

  it("logs a tool whose result never came, as when the call was stopped on it", () => {
    const lines = recordedLines("refused-partial");
    const cut = lines.findIndex((line) => line.startsWith('{"type":"user"'));
    const [, , answer] = parseLog(lines.slice(0, cut), timed(lines), "/work");
    expect(answer).toMatchObject({ kind: "tool", answeredAt: null, outcome: null });
  });
});
