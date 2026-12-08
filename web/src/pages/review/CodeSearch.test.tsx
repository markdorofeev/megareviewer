import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Guidance, ModelCall } from "../../../../src/domain/review/index.ts";
import { codeSearchLine, ModelCalls } from "./ModelCalls.tsx";
import { runLine } from "./UsageFooter.tsx";

const searched: ModelCall = {
  pass: "findings",
  attempt: 1,
  startedAt: "2026-12-08T10:00:00.000Z",
  durationMs: 9_300,
  outcome: "ok",
  problems: [],
  error: null,
  reads: [],
  searches: [
    {
      query: "check whether the payment service authorised the order",
      hits: [
        {
          repository: "github.com/microservices-demo/orders",
          path: "src/main/java/works/weave/socks/orders/controllers/OrdersController.java",
          fromLine: 78,
          toLine: 91,
          bytes: 878,
          cut: false,
        },
        {
          repository: "github.com/microservices-demo/orders",
          path: "src/main/java/works/weave/socks/orders/resources/PaymentResponse.java",
          fromLine: 1,
          toLine: 30,
          bytes: 1_200,
          cut: true,
        },
      ],
      durationMs: 230,
      error: null,
    },
    {
      query: "who reads the approved field",
      hits: [],
      durationMs: 10_000,
      error: "delphi-code took over 10 s",
    },
  ],
};

const option = {
  provider: "claude-code",
  providerName: "Claude Code",
  model: "claude-sonnet-5-5",
  modelName: "Sonnet 5.5",
  family: "Claude",
} as const;

describe("code search in Run details", () => {
  it("lists each search of a call with its hits by place, and a failed one with its error", () => {
    render(
      <ModelCalls
        calls={[searched]}
        option={null}
        codeSearch={{ status: "on", repositories: 12 }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Code search on 12 other repositories: 2 searches.");
    const log = within(dialog).getByRole("list", { name: "What it searched" });
    const [first, second] = within(log)
      .getAllByRole("listitem")
      .filter((item) => item.parentElement === log);
    expect(first?.textContent).toContain(
      "“check whether the payment service authorised the order”",
    );
    expect(first?.textContent).toContain(
      "github.com/microservices-demo/orders/src/main/java/works/weave/socks/orders/controllers/OrdersController.java:78–91",
    );
    expect(first?.textContent).toContain("PaymentResponse.java:1–30 (cut)");
    expect(second?.textContent).toContain("delphi-code took over 10 s");
  });

  it("says why a run with the flag on searched nothing, and nothing with it off", () => {
    const plain = { ...searched, searches: undefined };
    expect(codeSearchLine(null, [plain])).toBeNull();
    expect(codeSearchLine({ status: "not-installed", repositories: 0 }, [])).toBe(
      "Code search was on, but delphi-code isn't installed.",
    );
    expect(codeSearchLine({ status: "no-answer", repositories: 0 }, [])).toBe(
      "Code search was on, but delphi-code didn't answer.",
    );
    expect(codeSearchLine({ status: "nothing-else", repositories: 0 }, [])).toBe(
      "Code search was on, but delphi-code indexes no repository but this one.",
    );
    expect(codeSearchLine({ status: "on", repositories: 1 }, [plain])).toBe(
      "Code search on 1 other repository: the findings pass asked for none.",
    );
    render(<ModelCalls calls={[plain]} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(screen.getByRole("dialog").textContent).not.toContain("Code search");
    expect(screen.queryByRole("list", { name: "What it searched" })).toBeNull();
  });
});

describe("the usage line", () => {
  it("names code search when a pass searched, as it names line history", () => {
    const guidance: Guidance = {
      preferences: [],
      guidelines: [{ ref: "g1", path: "CLAUDE.md", bytes: 900, linkedFrom: null, given: "prompt" }],
      checks: [],
    };
    expect(runLine(option, guidance, [searched])).toBe(
      "Sonnet 5.5 through Claude Code with CLAUDE.md and code search",
    );
    expect(runLine(option, null, [{ ...searched, searches: [] }])).toBe(
      "Sonnet 5.5 through Claude Code",
    );
  });
});
