import { describe, expect, it } from "vitest";
import { renderTranscript, TranscriptId, transcriptIdOf } from "./transcript.ts";

describe("transcriptIdOf", () => {
  it("names a call by its pass, attempt and start, as a path and a URL can hold it", () => {
    const id = transcriptIdOf({
      pass: "findings",
      attempt: 2,
      startedAt: "2026-12-03T10:00:01.500Z",
    });
    expect(id).toBe("findings-2-1796292001500");
    expect(TranscriptId.safeParse(id).success).toBe(true);
  });

  it("adds a call's place among calls of its kind started together", () => {
    const id = transcriptIdOf(
      { pass: "fix-check", attempt: 1, startedAt: "2026-12-03T10:00:01.500Z" },
      3,
    );
    expect(id).toBe("fix-check-1-1796292001500-3");
    expect(TranscriptId.safeParse(id).success).toBe(true);
  });

  it("is no name that could leave a folder", () => {
    for (const name of [
      "../db.sqlite",
      "intent-1-1/..",
      "intent-1-1.txt",
      "Intent-1-1",
      "-1-1",
      "fix--check-1-1",
      "",
    ]) {
      expect(TranscriptId.safeParse(name).success).toBe(false);
    }
  });
});

describe("renderTranscript", () => {
  const heading = {
    pass: "findings",
    attempt: 2,
    startedAt: "2026-12-03T10:00:01.500Z",
    durationMs: 12_345,
    model: "Sonnet 5.5",
    outcome: "problems" as const,
    problems: ["Finding 1 is on lines its hunk doesn't show"],
    error: null,
  };

  it("says the call, then each part of its conversation whole, under its title", () => {
    const text = renderTranscript(heading, {
      transport: "Claude Code 2.1.310",
      entries: [
        { kind: "system", text: "You review code.\n<pr>…</pr>" },
        { kind: "user", text: "Find what's wrong." },
        { kind: "thinking", text: "The cache key…" },
        { kind: "tool-call", tool: "Read", input: '{"file_path":"REVIEW.md"}' },
        { kind: "tool-result", tool: "Read", text: "# Rules", refused: false },
        { kind: "tool-result", tool: "Read", text: "Outside the harness", refused: true },
        { kind: "text", text: "Done." },
        { kind: "transport", label: "Result", text: "success" },
      ],
    });
    expect(text).toBe(
      [
        "findings, attempt 2",
        "Model: Sonnet 5.5, through Claude Code 2.1.310",
        "Started 2026-12-03T10:00:01.500Z, took 12.3 s",
        "Outcome: Answered with problems",
        "- Finding 1 is on lines its hunk doesn't show",
        "",
        "━━ System ━━\nYou review code.\n<pr>…</pr>",
        "",
        "━━ megareviewer ━━\nFind what's wrong.",
        "",
        "━━ Model, thinking ━━\nThe cache key…",
        "",
        '━━ Model calls Read ━━\n{"file_path":"REVIEW.md"}',
        "",
        "━━ Read gave ━━\n# Rules",
        "",
        "━━ Read refused ━━\nOutside the harness",
        "",
        "━━ Model ━━\nDone.",
        "",
        "━━ Claude Code 2.1.310: Result ━━\nsuccess",
        "",
      ].join("\n"),
    );
  });

  it("says a failed call's error, and an unknown model", () => {
    const text = renderTranscript(
      { ...heading, outcome: "failed", problems: [], error: "Overloaded", model: null },
      { transport: "Codex", entries: [] },
    );
    expect(text).toBe(
      "findings, attempt 2\nModel: unknown, through Codex\nStarted 2026-12-03T10:00:01.500Z, took 12.3 s\nOutcome: Failed\nError: Overloaded\n",
    );
  });
});
