import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type LineHistoryView, TicketKey } from "../../../../src/domain/history/index.ts";
import { fixtureAnalysisView } from "../../../dev/fixtures/index.ts";
import { CitedLines, LineHistorySection, withCitations } from "./LineHistory.tsx";
import { ModelCalls } from "./ModelCalls.tsx";
import { runLine } from "./UsageFooter.tsx";

const sha = (digit: string) => digit.repeat(40);
const key = (text: string) => TicketKey.parse(text);

const read = {
  state: "read",
  checkout: { folder: "/home/lee/code/shop", baseCommit: sha("4") },
  gitMs: 412,
  gitProcesses: 22,
  jiraMs: 800,
  jiraRequests: 1,
} as const;

const given = {
  given: true,
  bytes: 3174,
  rangesCut: 0,
  pastChangesCut: 0,
  pastChanges: [
    {
      ref: "h1",
      commit: sha("4"),
      pullRequest: 812,
      tickets: [{ key: key("PAY-41"), type: "Bug" }],
      summary: "Customers charged twice on retry",
    },
    {
      ref: "h2",
      commit: sha("9"),
      pullRequest: null,
      tickets: [],
      summary: "Retry failed charges on gateway timeout",
    },
  ],
} as const;

const view: LineHistoryView = {
  read,
  counts: { hunks: 14, pastChanges: 9, tickets: 7, ticketsFromJira: 6, fixes: 3 },
  ticketTypes: ["Bug", "Story", "Task"],
  refusals: [
    {
      key: key("PAY-9"),
      message: "Issue does not exist or you do not have permission to see it.",
    },
  ],
  given,
  cited: {
    [sha("4")]: {
      commit: sha("4"),
      commitUrl: `https://github.com/acme/shop/commit/${sha("4")}`,
      ticket: { key: key("PAY-41"), url: "https://example.atlassian.net/browse/PAY-41" },
      summary: "Customers charged twice on retry",
    },
    [sha("9")]: {
      commit: sha("9"),
      commitUrl: `https://github.com/acme/shop/commit/${sha("9")}`,
      ticket: null,
      summary: "Retry failed charges on gateway timeout",
    },
  },
};

const section = (shown: LineHistoryView) => {
  render(<LineHistorySection view={shown} />);
  return screen.getByRole("region", { name: "Line history" });
};

describe("CitedLines", () => {
  it("says what each cited change was for, the key linking to the ticket and the commit to the host", () => {
    render(withCitations(view, <CitedLines commits={[sha("4"), sha("9"), sha("c")]} />));
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "From PAY-41: Customers charged twice on retry · 4444444",
      "From 9999999: Retry failed charges on gateway timeout",
    ]);
    expect(within(items[0] as HTMLElement).getByRole("link", { name: "PAY-41" })).toHaveProperty(
      "href",
      "https://example.atlassian.net/browse/PAY-41",
    );
    expect(within(items[1] as HTMLElement).getByRole("link", { name: "9999999" })).toHaveProperty(
      "href",
      `https://github.com/acme/shop/commit/${sha("9")}`,
    );
  });

  it("shows nothing with the flag off", () => {
    const { container } = render(withCitations(null, <CitedLines commits={[sha("4")]} />));
    expect(container.textContent).toBe("");
  });
});

describe("LineHistorySection", () => {
  it("says where history was read, what it found, and what the run was given with its refs", () => {
    const shown = section(view);
    expect(shown.textContent).toContain("Line history from /home/lee/code/shop at 4444444");
    expect(shown.textContent).toContain(
      "14 hunks · 9 past changes · 7 tickets, 6 from Jira and 1 from commit subjects · 3 fixes",
    );
    expect(shown.textContent).toContain("git 0.4 s in 22 processes · Jira 0.8 s in 1 request");
    expect(shown.textContent).toContain("Given to every pass: 3.1 KB");
    expect(
      within(shown)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "h14444444PR 812PAY-41 BugCustomers charged twice on retry",
      "h29999999Retry failed charges on gateway timeout",
    ]);
    expect(shown.textContent).toContain("Ticket types seen: Bug, Story, Task");
    expect(shown.textContent).toContain(
      "Jira couldn't fetch PAY-9: Issue does not exist or you do not have permission to see it.",
    );
  });

  it("says what it left out, and why a run wasn't given it", () => {
    const cut = section({
      ...view,
      read: { ...read, state: "cut" },
      given: { ...given, rangesCut: 4, pastChangesCut: 2 },
    });
    expect(cut.textContent).toContain("History was cut at 30 s");
    expect(cut.textContent).toContain("Cut to 16 KB: 4 ranges and 2 past changes left out");
    expect(cut.textContent).not.toContain("Given to every pass");
  });

  it.each([
    ["not-in", "Not given: history wasn't in when the run started"],
    ["did-not-fit", "Not given: the PR fit only without it"],
  ] as const)("says a run %s wasn't given it", (why, words) => {
    const shown = section({ ...view, given: { given: false, why } });
    expect(shown.textContent).toContain(words);
    expect(within(shown).queryAllByRole("row")).toEqual([]);
  });

  it("says why there's none, and what would fix it", () => {
    const shown = section({
      ...view,
      read: { state: "none", gap: "shallow-clone", folder: "/home/lee/code/shop" },
      counts: null,
      ticketTypes: [],
      refusals: [],
      given: { given: false, why: "no-history" },
    });
    expect(shown.textContent).toBe(
      "Line historyNo history: the clone at /home/lee/code/shop is shallow. git fetch --unshallow there would bring its history.",
    );
  });

  it("is in Run details only with the flag on", () => {
    const { unmount } = render(
      <ModelCalls
        calls={fixtureAnalysisView.analysis.modelCalls}
        option={null}
        lineHistory={view}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(screen.getByRole("region", { name: "Line history" })).toBeTruthy();
    unmount();
    render(<ModelCalls calls={fixtureAnalysisView.analysis.modelCalls} option={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Run details…" }));
    expect(screen.queryByRole("region", { name: "Line history" })).toBeNull();
  });
});

describe("the usage line", () => {
  it("names line history among what a run read", () => {
    const option = {
      provider: "claude-code",
      providerName: "Claude Code",
      model: "claude-sonnet-5-5",
      modelName: "Sonnet 5.5",
      family: "Claude",
    } as const;
    expect(runLine(option, null, [], true)).toBe(
      "Sonnet 5.5 through Claude Code with line history",
    );
    expect(runLine(option, null, [], false)).toBe("Sonnet 5.5 through Claude Code");
  });
});
