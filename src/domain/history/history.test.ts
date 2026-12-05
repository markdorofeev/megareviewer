import { describe, expect, it } from "vitest";
import { HunkId } from "../diff/index.ts";
import type { RepoRef } from "../review/index.ts";
import {
  blockBytes,
  citationsOn,
  fixesOf,
  historyCounts,
  isFix,
  type LineHistory,
  type LineHistoryBlock,
  lineHistoryLines,
  mergeRanges,
  oneLineSummary,
  type PastChange,
  pullRequestFromSubject,
  selectForBudget,
  summaryOf,
  TicketKey,
  type TicketSummary,
} from "./index.ts";

const repository: RepoRef = { host: "github", owner: "acme", repo: "shop" };
const sha = (digit: string) => digit.repeat(40);
const h1 = HunkId.parse("h_0000000000000001");
const h2 = HunkId.parse("h_0000000000000002");
const h3 = HunkId.parse("h_0000000000000003");
const key = (text: string) => TicketKey.parse(text);
const at = "2026-12-01T10:00:00.000Z";

const change = (commit: string, fields: Partial<PastChange> = {}): PastChange => ({
  repository,
  commit,
  mergedAt: "2025-03-14T09:00:00.000Z",
  pullRequest: null,
  subject: "Retry failed charges on gateway timeout",
  ticketKeys: [],
  ...fields,
});

const found = (text: string, summary: string, type: string): TicketSummary => ({
  found: true,
  key: key(text),
  summary,
  type,
  fetchedAt: at,
});

const refused = (text: string): TicketSummary => ({
  found: false,
  key: key(text),
  refusal: "Issue does not exist or you do not have permission to see it.",
  fetchedAt: at,
});

const READ = {
  state: "read",
  checkout: { folder: "/code/shop", baseCommit: sha("f") },
  gitMs: 400,
  gitProcesses: 4,
  jiraMs: 800,
  jiraRequests: 1,
} as const;

/** h1's lines 40–52 by a fix and a retry change, h2's by the retry change, h3's by a plain change. */
const history = (): LineHistory => {
  const fix = change(sha("a"), {
    pullRequest: 812,
    subject: "Merge pull request #812 from acme/PAY-41-idempotency",
    ticketKeys: [key("PAY-41")],
  });
  const retry = change(sha("b"), { mergedAt: "2024-11-02T09:00:00.000Z" });
  const plain = change(sha("c"), {
    subject: "Rename the charge's fields",
    ticketKeys: [key("PAY-9")],
  });
  return {
    read: READ,
    origins: [
      { hunkId: h1, range: { first: 40, last: 45 }, commit: sha("a") },
      { hunkId: h1, range: { first: 46, last: 48 }, commit: sha("a") },
      { hunkId: h1, range: { first: 49, last: 52 }, commit: sha("b") },
      { hunkId: h2, range: { first: 10, last: 12 }, commit: sha("b") },
      { hunkId: h3, range: { first: 5, last: 5 }, commit: sha("c") },
    ],
    changes: [
      { hunkId: h1, position: 0, commit: sha("b") },
      { hunkId: h1, position: 1, commit: sha("a") },
      { hunkId: h2, position: 0, commit: sha("b") },
      { hunkId: h3, position: 0, commit: sha("c") },
    ],
    pastChanges: new Map([
      [fix.commit, fix],
      [retry.commit, retry],
      [plain.commit, plain],
    ]),
    tickets: new Map([
      [key("PAY-41"), found("PAY-41", "Customers charged twice on retry", "Bug")],
      [key("PAY-9"), refused("PAY-9")],
    ]),
  };
};

const hunks = [
  { id: h1, path: "src/billing/charge.ts" },
  { id: h2, path: "src/billing/charge.ts" },
  { id: h3, path: "src/orders/order.ts" },
];

describe("isFix", () => {
  it("is a found ticket whose type names a fix, ignoring case", () => {
    for (const type of ["Bug", "defect", "INCIDENT", " Hotfix "]) {
      expect(isFix(found("PAY-1", "x", type))).toBe(true);
    }
  });

  it("isn't another type, a refused ticket or none", () => {
    expect(isFix(found("PAY-1", "Fix the typo", "Story"))).toBe(false);
    expect(isFix(found("PAY-1", "x", "Bugfix"))).toBe(false);
    expect(isFix(refused("PAY-1"))).toBe(false);
    expect(isFix(undefined)).toBe(false);
  });
});

describe("summaryOf", () => {
  it("is the first found ticket's summary", () => {
    const tickets = new Map([
      [key("PAY-2"), refused("PAY-2")],
      [key("PAY-3"), found("PAY-3", "Refunds issued twice", "Bug")],
    ]);
    expect(summaryOf(change(sha("a"), { ticketKeys: [key("PAY-2"), key("PAY-3")] }), tickets)).toBe(
      "Refunds issued twice",
    );
  });

  it("is the subject without a found ticket, on one line and cut to 255 characters", () => {
    expect(summaryOf(change(sha("a"), { subject: "Retry\n  on timeout " }), new Map())).toBe(
      "Retry on timeout",
    );
    const long = oneLineSummary("x".repeat(300));
    expect(long).toHaveLength(255);
    expect(long.endsWith("…")).toBe(true);
    expect(oneLineSummary("y".repeat(255))).toBe("y".repeat(255));
  });
});

describe("fixesOf", () => {
  it("is the hunk's changes with a fix among their tickets, newest first", () => {
    expect(fixesOf(h1, history())).toEqual([sha("a")]);
    expect(fixesOf(h2, history())).toEqual([]);
    expect(fixesOf(h3, history())).toEqual([]);
  });
});

describe("mergeRanges", () => {
  it("joins adjacent and overlapping lines of one commit in one hunk", () => {
    expect(mergeRanges(history().origins)).toEqual([
      { hunkId: h1, range: { first: 40, last: 48 }, commit: sha("a") },
      { hunkId: h1, range: { first: 49, last: 52 }, commit: sha("b") },
      { hunkId: h2, range: { first: 10, last: 12 }, commit: sha("b") },
      { hunkId: h3, range: { first: 5, last: 5 }, commit: sha("c") },
    ]);
  });

  it("keeps lines apart across a gap, another commit or another hunk", () => {
    const origins = [
      { hunkId: h2, range: { first: 1, last: 2 }, commit: sha("a") },
      { hunkId: h1, range: { first: 4, last: 6 }, commit: sha("a") },
      { hunkId: h1, range: { first: 1, last: 2 }, commit: sha("a") },
      { hunkId: h1, range: { first: 3, last: 3 }, commit: sha("b") },
    ];
    expect(mergeRanges(origins).map(({ hunkId, range }) => [hunkId, range.first])).toEqual([
      [h1, 1],
      [h1, 3],
      [h1, 4],
      [h2, 1],
    ]);
  });
});

describe("pullRequestFromSubject", () => {
  it("reads the number each host writes", () => {
    expect(pullRequestFromSubject("Merge pull request #812 from acme/PAY-41")).toBe(812);
    expect(pullRequestFromSubject("Skip the charge when the key was seen (#901)")).toBe(901);
    expect(pullRequestFromSubject("Merged in PAY-41 (pull request #77)")).toBe(77);
  });

  it("is null when the subject names none", () => {
    expect(pullRequestFromSubject("Fix #12 in the middle of a sentence")).toBeNull();
    expect(pullRequestFromSubject("Retry failed charges")).toBeNull();
    expect(pullRequestFromSubject("Merge branch 'main' into feature")).toBeNull();
    expect(pullRequestFromSubject("Bump (#0)")).toBeNull();
  });
});

describe("citationsOn", () => {
  it("keeps the commits the finding's hunk has, in an origin or among its changes, each once", () => {
    const finding = { lines: { hunkId: h2 }, history: [sha("b"), sha("b"), sha("a"), "h7"] };
    expect(citationsOn(finding, history())).toEqual([sha("b")]);
    expect(citationsOn({ lines: { hunkId: h1 }, history: [sha("a")] }, history())).toEqual([
      sha("a"),
    ]);
    expect(citationsOn({ lines: { hunkId: h1 }, history: [] }, history())).toEqual([]);
  });
});

describe("historyCounts", () => {
  it("counts the hunks, the past changes, the tickets by where they came from and the fixes", () => {
    expect(historyCounts(history())).toEqual({
      hunks: 3,
      pastChanges: 3,
      tickets: 2,
      ticketsFromJira: 1,
      fixes: 1,
    });
  });
});

describe("selectForBudget", () => {
  it("gives the whole history when it fits, past changes in the order the hunks cite them", () => {
    const selected = selectForBudget(history(), hunks, 16 * 1024);
    if (selected === null || "over" in selected) throw new Error("expected a block");
    const { block } = selected;
    expect(block.pastChanges.map((one) => one.commit)).toEqual([sha("a"), sha("b"), sha("c")]);
    expect(block.pastChanges[0]).toEqual({
      commit: sha("a"),
      merged: "2025-03",
      pullRequest: 812,
      tickets: [{ key: "PAY-41", type: "Bug", summary: "Customers charged twice on retry" }],
      summary: null,
    });
    // A refused key leaves the subject as the summary.
    expect(block.pastChanges[2]?.summary).toBe("Rename the charge's fields");
    expect(block.hunks[0]).toEqual({
      hunkId: h1,
      changes: 2,
      fixes: [sha("a")],
      ranges: [
        { range: { first: 40, last: 48 }, commit: sha("a") },
        { range: { first: 49, last: 52 }, commit: sha("b") },
      ],
    });
    expect(selected.bytes).toBe(blockBytes(block));
    expect(lineHistoryLines(block, { text: (t) => t, attributes: () => "" })).toContain("40–48 h1");
  });

  it("is null when no hunk has history", () => {
    expect(
      selectForBudget({ ...history(), origins: [], changes: [] }, hunks, 16 * 1024),
    ).toBeNull();
    expect(selectForBudget(history(), [], 16 * 1024)).toBeNull();
  });

  it("cuts the ranges of hunks without fixes first, from the last file, and says how many", () => {
    const whole = selectForBudget(history(), hunks, 1_000_000);
    if (whole === null || "over" in whole) throw new Error("expected a block");
    const cut = selectForBudget(history(), hunks, whole.bytes - 1);
    if (cut === null || "over" in cut) throw new Error("expected a cut block");
    expect(cut.block.hunks.map((hunk) => hunk.hunkId)).toEqual([h1, h2]);
    expect(cut.block.rangesCut).toBe(1);
    expect(cut.block.pastChanges.map((one) => one.commit)).toEqual([sha("a"), sha("b")]);
    expect(lineHistoryLines(cut.block, { text: (t) => t, attributes: () => "" })).toContain(
      "and 1 more ranges",
    );
  });

  it("then drops the past changes only a fix names, and is over when still too large", () => {
    const fixOnly: LineHistory = {
      ...history(),
      origins: history().origins.filter((origin) => origin.commit !== sha("a")),
    };
    const atLeast = (block: LineHistoryBlock) => blockBytes(block);
    const whole = selectForBudget(fixOnly, hunks, 1_000_000);
    if (whole === null || "over" in whole) throw new Error("expected a block");
    const withoutPlain = selectForBudget(fixOnly, hunks.slice(0, 1), 1_000_000);
    if (withoutPlain === null || "over" in withoutPlain) throw new Error("expected a block");
    const dropped = selectForBudget(fixOnly, hunks, atLeast(withoutPlain.block) - 1);
    if (dropped === null || "over" in dropped) throw new Error("expected a cut block");
    expect(dropped.block.pastChanges.map((one) => one.commit)).toEqual([sha("b")]);
    expect(dropped.block.pastChangesCut).toBe(1);
    expect(dropped.block.hunks[0]?.fixes).toEqual([]);
    expect(selectForBudget(fixOnly, hunks, 10)).toEqual({ over: true });
  });
});
