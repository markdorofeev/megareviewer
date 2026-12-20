import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  type Clarification,
  clarificationId,
  type FixCheck,
  type ModelCall,
  ModelCall as ModelCallSchema,
  type ModelUsage,
  PointId,
  TranscriptId,
} from "../../../../src/domain/review/index.ts";
import { fixtureAnalysisView } from "../../../dev/fixtures/index.ts";
import { chronological, formatOffset, ModelCalls, timeSpent } from "./ModelCalls.tsx";

const calls = fixtureAnalysisView.analysis.modelCalls;

/** A pass of a run stored while there was one. */
const failed: ModelCall = {
  pass: "decisions",
  attempt: 1,
  startedAt: "2026-10-21T09:00:31.200Z",
  durationMs: 4_000,
  outcome: "failed",
  problems: [],
  error: { kind: "overloaded", message: "Anthropic is overloaded or failing: 529" },
  reads: [],
};

describe("ModelCalls", () => {
  it("lists every call in the order it started, a retry after its first try", () => {
    const passes = chronological(calls).map((call) => `${call.pass}/${call.attempt}`);
    expect(passes).toEqual(["intent/1", "findings/1", "findings/2"]);
  });

  it("says why a pass ran again, and why one failed", () => {
    render(
      <ModelCalls calls={[...calls, failed]} option={fixtureAnalysisView.analysis.modelOption} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const dialog = screen.getByRole("dialog", { name: "Claude's calls" });

    expect(
      within(dialog).getByText(
        /^On Sonnet 5\.5 through Claude Code\. 128\.3 s from the first call/,
      ),
    ).toBeTruthy();
    const findings = within(dialog).getAllByRole("row")[2];
    expect(findings?.textContent).toContain("⚠ 2 problems");
    expect(findings?.textContent).toContain(
      "Finding 4's explanation is longer than 300 characters.",
    );
    expect(within(dialog).getByRole("row", { name: /Decisions/ }).textContent).toContain(
      "✕ Failed: overloaded",
    );
    expect(within(dialog).getByText("Anthropic is overloaded or failing: 529")).toBeTruthy();
  });

  it("says the effort the run asked of its findings pass, and nothing for a run that kept none", () => {
    const option = fixtureAnalysisView.analysis.modelOption;
    const { unmount } = render(
      <ModelCalls calls={calls} option={option} findingsEffort="medium" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(
      screen.getByText(
        /^On Sonnet 5\.5 through Claude Code, the findings pass at medium effort\. \d/,
      ),
    ).toBeTruthy();
    unmount();
    render(<ModelCalls calls={calls} option={null} findingsEffort="high" />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(screen.getByText(/^The findings pass at high effort\. \d/)).toBeTruthy();
  });

  it("links each call's transcript to open in a tab of its own, and no call that kept none", () => {
    const kept = { ...failed, transcript: TranscriptId.parse("decisions-1-1792573231200") };
    render(
      <ModelCalls
        calls={[...calls, kept]}
        option={fixtureAnalysisView.analysis.modelOption}
        transcriptUrl={(transcript) => `/t/${transcript}`}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const dialog = screen.getByRole("dialog", { name: "Claude's calls" });

    const links = within(dialog).getAllByRole("link", { name: "Transcript" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/t/decisions-1-1792573231200",
    ]);
    expect(links[0]?.getAttribute("target")).toBe("_blank");
  });

  it("lists what each call read of the harness, and what it was refused", () => {
    const read = (path: string, lines: readonly [number, number] | null, outcome = "read") => ({
      path,
      fromLine: lines?.[0] ?? null,
      toLine: lines?.[1] ?? null,
      outcome: outcome === "read" ? ("read" as const) : ("refused" as const),
    });
    const reading: ModelCall = {
      ...failed,
      error: { kind: "reader", message: "The pass was stopped: it tried to read /etc/hosts." },
      reads: [
        read("harness/docs/rules.md", null),
        read("harness/docs/rules.md", null),
        read("harness/ARCHITECTURE.md", [27, 69]),
        read("/etc/hosts", null, "refused"),
      ],
    };
    render(<ModelCalls calls={[reading]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const row = within(screen.getByRole("dialog")).getAllByRole("row")[1];
    expect(row?.textContent).toContain("it tried to read /etc/hosts");
    const log = within(row as HTMLElement).getByRole("list", { name: "What it read" });
    expect(
      within(log)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Read harness/docs/rules.md",
      "Read harness/docs/rules.md",
      "Read harness/ARCHITECTURE.md, lines 27–69",
      "Refused /etc/hosts",
    ]);
  });

  it("logs each read by round, a search once per file it showed, and why one was refused", () => {
    const reading: ModelCall = {
      ...failed,
      outcome: "ok",
      error: null,
      reader: "on",
      readable: 12,
      reads: [
        {
          path: "harness/CLAUDE.md",
          fromLine: null,
          toLine: null,
          outcome: "read",
          round: 1,
          tool: "read",
        },
        ...["harness/docs/rules.md", "harness/docs/plan.md"].map((path) => ({
          path,
          fromLine: null,
          toLine: null,
          outcome: "read" as const,
          round: 2,
          tool: "search" as const,
          search: { pattern: "cents", path: "harness" },
        })),
        {
          path: "harness/none.md",
          fromLine: null,
          toLine: null,
          outcome: "refused",
          round: 3,
          tool: "read",
          reason: "the file doesn't exist",
        },
      ],
    };
    const without: ModelCall = { ...failed, attempt: 2, reader: "off" };
    render(<ModelCalls calls={[reading, without]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const [, first, second] = within(screen.getByRole("dialog")).getAllByRole("row");
    expect(first?.textContent).toContain("Read tool on 12 files");
    const log = within(first as HTMLElement).getByRole("list", { name: "What it read" });
    expect(
      within(log)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "R1Read harness/CLAUDE.md",
      "R2Searched “cents” in harness: harness/docs/rules.md",
      "R2Searched “cents” in harness: harness/docs/plan.md",
      "R3Refused harness/none.md: the file doesn't exist",
    ]);
    expect(second?.textContent).toContain("Without the read tool");
  });

  it("says how many requests a call stored before logs took, what it refused and what found nothing", () => {
    const session: ModelCall = {
      ...failed,
      pass: "findings",
      outcome: "ok",
      error: null,
      session: {
        turns: 2,
        log: [],
        refusals: ["Output does not match required schema: /severity: must be equal to one of"],
        emptySearches: [{ pattern: "tenant_id", path: "harness/docs" }],
        stopped: false,
      },
    };
    const once: ModelCall = {
      ...session,
      attempt: 2,
      session: { turns: 1, log: [], refusals: [], emptySearches: [], stopped: false },
    };
    render(<ModelCalls calls={[session, once]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const [, first, second] = within(screen.getByRole("dialog")).getAllByRole("row");
    expect(first?.textContent).toContain(
      "2 requests to the modelAnswers Claude Code refusedOutput does not match required schema: /severity: must be equal to one ofSearched and found nothingtenant_id in harness/docs",
    );
    expect(second?.textContent).toBe("Findings · again+0:004.0 s✓ Answered");
  });

  it("logs a call: where its time went, each request with what it used, and what the model did in it", () => {
    const tokens = {
      inputTokens: 2,
      cacheReadTokens: 132_207,
      cacheWriteTokens: 2_692,
      outputTokens: 269,
    };
    const tool = {
      kind: "tool",
      pattern: null,
      fromLine: null,
      toLine: null,
      reason: null,
    } as const;
    const logged: ModelCall = {
      ...failed,
      pass: "findings",
      outcome: "ok",
      error: null,
      durationMs: 40_500,
      reads: [{ path: "harness/README.md", fromLine: 166, toLine: 195, outcome: "read" }],
      reader: "on",
      readable: 1,
      session: {
        turns: 2,
        log: [
          { kind: "request", at: 1_900, endedAt: 2_800, tokens },
          { kind: "thought", at: 1_900, ms: 400 },
          {
            ...tool,
            at: 2_300,
            ms: 100,
            tool: "read",
            target: "harness/README.md",
            fromLine: 166,
            toLine: 195,
            answeredAt: 2_500,
            outcome: "done",
          },
          {
            ...tool,
            at: 2_400,
            ms: 100,
            tool: "search",
            target: "harness",
            pattern: "token",
            answeredAt: 2_600,
            outcome: "nothing",
          },
          { kind: "request", at: 4_100, endedAt: 40_400, tokens: null },
          { kind: "thought", at: 4_100, ms: 30_200 },
          {
            ...tool,
            at: 34_300,
            ms: 6_100,
            tool: "answer",
            target: null,
            answeredAt: 40_400,
            outcome: "refused",
            reason: "It didn't match the answer's schema",
          },
        ],
        refusals: ["It didn't match the answer's schema"],
        emptySearches: [{ pattern: "token", path: "harness" }],
        stopped: false,
      },
    };
    render(<ModelCalls calls={[logged]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "Thinking 30.6 s · writing 6.3 s · tools 0.2 s · waiting for the model 3.4 s",
      ),
    ).toBeTruthy();
    expect(
      within(within(dialog).getByRole("list", { name: "Log" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "1.9 sRequest 1 0.9 s, 132k from the cache, 3k written, 269 out",
      "1.9 sThought 0.4 s",
      "2.3 sRead harness/README.md, lines 166–195",
      "2.4 sSearched “token” in harness, found nothing",
      "4.1 sRequest 2 36.3 s",
      "4.1 sThought 30.2 s",
      "34.3 sWrote an answer 6.1 s, Claude Code refused it: It didn't match the answer's schema",
    ]);
    expect(within(dialog).queryByRole("list", { name: "What it read" })).toBeNull();
    expect(within(dialog).queryByText("Answers Claude Code refused")).toBeNull();
    expect(within(dialog).getByText(/^Read tool on 1 file/)).toBeTruthy();
  });

  it("says where a call's time went from what it has, and nothing for a log without times", () => {
    const answer = {
      kind: "tool",
      at: 1_500,
      ms: 2_300,
      tool: "answer",
      target: null,
      pattern: null,
      fromLine: null,
      toLine: null,
      answeredAt: 3_800,
      outcome: "done",
      reason: null,
    } as const;
    expect(timeSpent([answer], 3_900)).toBe("Writing 2.3 s · waiting for the model 1.6 s");
    expect(timeSpent([{ ...answer, ms: 0, answeredAt: 1_500 }], 3_900)).toBeNull();
  });

  it("says what each call of the run used, and draws where in the run it ran", () => {
    const [intentCall, findingsCall] = chronological(calls);
    const used = (call: ModelCall | undefined, cacheReadTokens: number): ModelUsage => ({
      pass: call?.pass ?? "intent",
      inputTokens: 2,
      cacheReadTokens,
      cacheWriteTokens: 1_045,
      outputTokens: 360,
      costUsd: 0.0084,
      billing: "api",
      ...(call === undefined ? {} : { startedAt: call.startedAt }),
    });
    render(
      <ModelCalls
        calls={calls}
        usage={[used(intentCall, 5_816), used(findingsCall, 12_400)]}
        option={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const [, intent, findings, retry] = within(screen.getByRole("dialog")).getAllByRole("row");
    expect(intent?.textContent).toContain("6k from the cache, 1k written, 360 out, $0.01");
    expect(findings?.textContent).toContain("12k from the cache, 1k written, 360 out, $0.01");
    expect(retry?.textContent).not.toContain("from the cache");
    const bars = [intent, findings, retry].map(
      (row) => row?.querySelector<HTMLElement>("[aria-hidden] > div")?.style.left,
    );
    expect(bars[0]).toBe("0%");
    expect(bars.every((left) => left !== undefined)).toBe(true);
  });

  it("says when megareviewer took an answer Claude Code refused and stopped the session", () => {
    const stopped: ModelCall = {
      ...failed,
      outcome: "ok",
      error: null,
      session: {
        turns: 1,
        log: [],
        refusals: ["root: must have required property 'note'"],
        emptySearches: [],
        stopped: true,
      },
    };
    render(<ModelCalls calls={[stopped]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Stopped there: megareviewer's own checks took the refused answer",
      ),
    ).toBeTruthy();
  });

  it("parses a call stored before sessions were recorded, and says nothing of one", () => {
    expect(ModelCallSchema.parse(failed)).not.toHaveProperty("session");
  });

  it("lists each question about a point after the run's calls, with what it used, and not the one still answering", () => {
    const at = (order: number) => `2026-10-21T10:0${order}:00.000Z`;
    const question = (order: number, answered: boolean): Clarification => ({
      id: clarificationId(fixtureAnalysisView.analysis.id, PointId.parse("f1"), order),
      pointId: PointId.parse("f1"),
      order,
      question: `Question ${order}?`,
      answer: answered ? "Yes." : null,
      state: answered ? "answered" : "answering",
      error: null,
      askedAt: at(order),
      endedAt: answered ? at(order) : null,
      call: answered
        ? {
            pass: "clarification",
            attempt: 1,
            startedAt: at(order),
            durationMs: 4_200,
            outcome: "ok",
            problems: [],
            error: null,
            reads: [],
            transcript: TranscriptId.parse(`clarification-1-${Date.parse(at(order))}`),
          }
        : null,
      usage: answered
        ? {
            pass: "clarification",
            inputTokens: 2,
            cacheReadTokens: 5_816,
            cacheWriteTokens: 1_045,
            outputTokens: 360,
            costUsd: 0.0084,
            billing: "plan",
          }
        : null,
    });
    render(
      <ModelCalls
        calls={calls}
        clarifications={[question(2, false), question(1, true)]}
        option={fixtureAnalysisView.analysis.modelOption}
        transcriptUrl={(transcript) => `/t/${transcript}`}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const rows = within(screen.getByRole("dialog")).getAllByRole("row");
    const last = rows.at(-1);
    expect(rows).toHaveLength(calls.length + 2);
    expect(last?.textContent).toContain("Question");
    expect(last?.textContent).toContain("Question 1?");
    expect(last?.textContent).toContain("6k from the cache, 1k written, 360 out, ≈ $0.01");
    expect(within(last ?? document.body).getByRole("link", { name: "Transcript" })).toBeTruthy();
    expect(screen.getByText(/128\.3 s from the first call/)).toBeTruthy();
  });

  it("lists a fix check's notes as they are, an answer without problems still answered", () => {
    const check: FixCheck = {
      threadId: "T1",
      lastReviewHead: "e".repeat(40),
      state: "done",
      verdict: "addressed",
      reason: "Done.",
      lines: [],
      error: null,
      startedAt: "2026-10-21T10:05:00.000Z",
      endedAt: "2026-10-21T10:05:02.000Z",
      call: {
        pass: "fix-check",
        attempt: 1,
        startedAt: "2026-10-21T10:05:00.000Z",
        durationMs: 1_800,
        outcome: "ok",
        problems: [],
        notes: ["Clipped src/a.ts:8-10 (new) to src/a.ts:9 (new): the rest is outside the lines"],
        error: null,
        reads: [],
      },
      usage: null,
    };
    render(
      <ModelCalls
        calls={calls}
        fixChecks={[{ check, thread: "Cap the total wait" }]}
        option={fixtureAnalysisView.analysis.modelOption}
        transcriptUrl={(transcript) => `/t/${transcript}`}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const last = within(screen.getByRole("dialog")).getAllByRole("row").at(-1);
    expect(last?.textContent).toContain("✓ Answered");
    expect(last?.querySelector("[data-slot=call-notes]")?.textContent).toContain(
      "Clipped src/a.ts:8-10",
    );
  });

  it("lists each thread's fix check after the questions, with its thread's words, and not one checking", () => {
    const fixCheck = (threadId: string, done: boolean): FixCheck => ({
      threadId,
      lastReviewHead: "e".repeat(40),
      state: done ? "done" : "checking",
      verdict: done ? "partly" : null,
      reason: done ? "Half of it." : null,
      lines: [],
      error: null,
      startedAt: "2026-10-21T10:05:00.000Z",
      endedAt: done ? "2026-10-21T10:05:02.000Z" : null,
      call: done
        ? {
            pass: "fix-check",
            attempt: 1,
            startedAt: "2026-10-21T10:05:00.000Z",
            durationMs: 1_800,
            outcome: "problems",
            problems: ["Dropped src/a.ts:9 (new): not in the changes since the last review"],
            error: null,
            reads: [],
            transcript: TranscriptId.parse("fix-check-1-1792577100000-1"),
          }
        : null,
      usage: null,
    });
    render(
      <ModelCalls
        calls={calls}
        fixChecks={[
          { check: fixCheck("T1", true), thread: "Cap the total wait" },
          { check: fixCheck("T2", false), thread: "Still checking" },
        ]}
        option={fixtureAnalysisView.analysis.modelOption}
        transcriptUrl={(transcript) => `/t/${transcript}`}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const rows = within(screen.getByRole("dialog")).getAllByRole("row");
    expect(rows).toHaveLength(calls.length + 2);
    const last = rows.at(-1);
    expect(last?.textContent).toContain("Fix check");
    expect(last?.textContent).toContain("Cap the total wait");
    expect(last?.textContent).toContain("Dropped src/a.ts:9");
    expect(within(last ?? document.body).getByRole("link", { name: "Transcript" })).toBeTruthy();
  });

  it("shows nothing before Claude has run", () => {
    const { container } = render(<ModelCalls calls={[]} option={null} />);
    expect(container.textContent).toBe("");
  });

  it("counts from the run's first call", () => {
    expect([formatOffset(0), formatOffset(65_400), formatOffset(600_000)]).toEqual([
      "+0:00",
      "+1:05",
      "+10:00",
    ]);
  });
});
