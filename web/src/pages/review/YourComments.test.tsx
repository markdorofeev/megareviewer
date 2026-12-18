import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ThreadFixCheck } from "../../../../contracts/index.ts";
import type { FixCheck, FixVerdict, ReviewThread } from "../../../../src/domain/review/index.ts";
import { fixtureThreads } from "../../../dev/fixtures/index.ts";
import { TooltipProvider } from "../../ui/tooltip.tsx";
import { fixOrder, YourComments } from "./YourComments.tsx";

const [base] = fixtureThreads.threads;
if (base === undefined) throw new Error("No fixture thread");

const thread = (id: string, words: string): ReviewThread => ({
  ...base,
  id,
  resolved: false,
  comments: base.comments.slice(0, 1).map((one) => ({ ...one, id: `${id}_c`, body: words })),
});

const A = thread("PRRT_a", "First thread");
const B = thread("PRRT_b", "Second thread");
const C = thread("PRRT_c", "Third thread");

const check = (threadId: string, state: FixCheck["state"], verdict: FixVerdict | null = null) =>
  ({
    threadId,
    lastReviewHead: "e".repeat(40),
    state,
    verdict,
    reason: verdict === null ? null : "Because.",
    lines: [],
    error: state === "failed" ? "The plan's limit is reached" : null,
    startedAt: "2026-12-18T10:00:00Z",
    endedAt: state === "checking" ? null : "2026-12-18T10:00:02Z",
    call: null,
    usage: null,
  }) satisfies FixCheck;

const fixes = (...checks: FixCheck[]): ReadonlyMap<string, ThreadFixCheck> =>
  new Map(
    checks.map((one) => [
      one.threadId,
      { threadId: one.threadId, facts: { touched: false, tested: null }, check: one },
    ]),
  );

const rows = () =>
  within(screen.getByRole("region", { name: "Your comments" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);

const renderList = (map: ReadonlyMap<string, ThreadFixCheck>, onRetry = vi.fn()) => {
  const result = render(
    <TooltipProvider>
      <YourComments threads={[A, B, C]} fixes={map} onOpen={() => {}} onRetry={onRetry} />
    </TooltipProvider>,
  );
  const rerender = (next: ReadonlyMap<string, ThreadFixCheck>) =>
    result.rerender(
      <TooltipProvider>
        <YourComments threads={[A, B, C]} fixes={next} onOpen={() => {}} onRetry={onRetry} />
      </TooltipProvider>,
    );
  return { rerender, onRetry };
};

describe("fixOrder", () => {
  it("puts unchecked and failed first, then not addressed to addressed, the order kept within", () => {
    expect(
      fixOrder(
        [A, B, C],
        fixes(check(A.id, "done", "addressed"), check(B.id, "done", "not-addressed")),
      ),
    ).toEqual([C.id, B.id, A.id]);
    expect(fixOrder([A, B, C], fixes(check(B.id, "failed")))).toEqual([A.id, B.id, C.id]);
  });
});

describe("YourComments", () => {
  it("says each verdict with its glyph and word, addressed in the solid pill", () => {
    renderList(
      fixes(
        check(A.id, "done", "addressed"),
        check(B.id, "done", "partly"),
        check(C.id, "done", "explained"),
      ),
    );
    expect(rows()).toEqual([
      expect.stringMatching(/Second thread.*≈Partly$/),
      expect.stringMatching(/Third thread.*↩Explained$/),
      expect.stringMatching(/First thread.*✓Addressed$/),
    ]);
    expect(document.querySelector("[data-verdict=addressed]")?.className).toContain(
      "bg-foreground",
    );
    expect(document.querySelector("[data-verdict=partly]")?.className).toContain("border");
  });

  it("shimmers with no word while checking, and says a failed check couldn't, with Retry", () => {
    const { onRetry } = renderList(fixes(check(A.id, "checking"), check(B.id, "failed")));
    expect(document.querySelectorAll("[data-slot=fix-checking]")).toHaveLength(1);
    const failedRow = screen.getByText("Couldn't check").closest("li");
    if (failedRow === null) throw new Error("No row");
    fireEvent.click(within(failedRow).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(B.id);
  });

  it("lands a verdict once it was seen checking, and not one that was there already", () => {
    const { rerender } = renderList(fixes(check(A.id, "checking"), check(B.id, "done", "partly")));
    expect(document.querySelector("[data-verdict=partly]")?.getAttribute("data-landed")).toBeNull();
    rerender(fixes(check(A.id, "done", "unclear"), check(B.id, "done", "partly")));
    expect(document.querySelector("[data-verdict=unclear]")?.getAttribute("data-landed")).toBe(
      "true",
    );
  });

  it("holds the rows' order while the pointer is on them, and moves them once it leaves", () => {
    const { rerender } = renderList(fixes(check(A.id, "checking"), check(B.id, "checking")));
    const list = screen.getByRole("list");
    fireEvent.pointerEnter(list);
    rerender(fixes(check(A.id, "done", "addressed"), check(B.id, "checking")));
    expect(rows()[0]).toMatch(/^First thread/);
    act(() => {
      fireEvent.pointerLeave(list);
    });
    expect(rows().map((row) => row?.split(" ")[0])).toEqual(["Second", "Third", "First"]);
  });
});
