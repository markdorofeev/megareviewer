import { describe, expect, it } from "vitest";
import {
  type BarState,
  barButtons,
  menuLabel,
  OWN_PR,
  verdictAfter,
  verdictLabel,
} from "./header-buttons.ts";

const state = (overrides: Partial<BarState> = {}): BarState => ({
  aiDone: false,
  running: false,
  pending: 0,
  isAuthor: false,
  stale: false,
  verdict: null,
  ...overrides,
});

const submit = (overrides: Partial<BarState> = {}) => barButtons(state(overrides)).submit;

describe("barButtons", () => {
  it("offers Approve, in outline, before Claude's run with nothing pending", () => {
    expect(submit()).toEqual({
      main: "approve",
      filled: false,
      count: 0,
      disabledReason: null,
      menu: ["request_changes", "comment"],
    });
    expect(barButtons(state()).revoke).toBe(false);
  });

  it("fills Approve once Claude's run is done and nothing is pending", () => {
    expect(submit({ aiDone: true })).toMatchObject({ main: "approve", filled: true });
  });

  it("fills nothing while Claude runs again", () => {
    expect(submit({ aiDone: true, running: true })?.filled).toBe(false);
  });

  it("makes Submit review the filled main action while comments wait, approving in its menu", () => {
    for (const aiDone of [false, true]) {
      expect(submit({ aiDone, pending: 3 })).toEqual({
        main: "review",
        filled: true,
        count: 3,
        disabledReason: null,
        menu: ["approve", "request_changes"],
      });
    }
  });

  it("disables Approve on the reviewer's own PR, and offers only a comment", () => {
    expect(submit({ aiDone: true, isAuthor: true })).toEqual({
      main: "approve",
      filled: false,
      count: 0,
      disabledReason: OWN_PR,
      menu: ["comment"],
    });
    expect(submit({ isAuthor: true, pending: 1 })).toMatchObject({ main: "review", menu: [] });
  });

  it("lets the reviewer approve a PR with new commits, without filling Approve", () => {
    expect(submit({ aiDone: true, stale: true })).toMatchObject({
      main: "approve",
      filled: false,
      disabledReason: null,
    });
    expect(submit({ stale: true, pending: 1 })?.filled).toBe(true);
    expect(submit({ stale: true, isAuthor: true })?.disabledReason).toBe(OWN_PR);
  });

  it("shows only Revoke approval once the reviewer has approved and nothing waits", () => {
    expect(barButtons(state({ aiDone: true, verdict: "approved" }))).toEqual({
      revoke: true,
      submit: null,
    });
    expect(barButtons(state({ verdict: "approved", stale: true })).revoke).toBe(true);
  });

  it("brings Submit review back, filled, beside Revoke once comments wait", () => {
    const buttons = barButtons(state({ aiDone: true, verdict: "approved", pending: 2 }));
    expect(buttons.revoke).toBe(true);
    expect(buttons.submit).toMatchObject({
      main: "review",
      filled: true,
      menu: ["request_changes"],
    });
  });

  it("fills Approve after a comment, but not after the reviewer requested changes", () => {
    expect(submit({ aiDone: true, verdict: "commented" })?.filled).toBe(true);
    expect(submit({ aiDone: true, verdict: "changes-requested" })).toMatchObject({
      main: "approve",
      filled: false,
      disabledReason: null,
    });
  });
});

describe("menuLabel", () => {
  it("says the waiting comments go with an approval", () => {
    expect(menuLabel("approve", 1)).toBe("Approve with 1 comment…");
    expect(menuLabel("approve", 2)).toBe("Approve with 2 comments…");
    expect(menuLabel("request_changes", 2)).toBe("Request changes…");
    expect(menuLabel("comment", 0)).toBe("Comment…");
  });
});

describe("verdictLabel", () => {
  const receipt = {
    url: "https://github.com/acme/shop/pull/1#r1",
    publishedAt: "",
    postedCommentIds: {},
  };

  it("says the host's verdict, linking to the latest review published here", () => {
    expect(verdictLabel("approved", true, receipt)).toEqual({
      kind: "approved",
      url: receipt.url,
      posted: 0,
    });
    expect(verdictLabel("commented", true, null, 2)).toEqual({
      kind: "commented",
      url: null,
      posted: 2,
    });
  });

  it("says nothing when the host knows no verdict of the reviewer's, a revoked one say", () => {
    expect(verdictLabel(null, true, receipt)).toBeNull();
  });

  it("falls back to Submitted while the host's verdict is unknown", () => {
    expect(verdictLabel(null, false, receipt, 1)).toEqual({
      kind: "submitted",
      url: receipt.url,
      posted: 1,
    });
    expect(verdictLabel(null, false, null)).toBeNull();
  });
});

describe("verdictAfter", () => {
  it("takes the published verdict, and a comment leaves an earlier one standing", () => {
    expect(verdictAfter("approve", null)).toBe("approved");
    expect(verdictAfter("request_changes", "approved")).toBe("changes-requested");
    expect(verdictAfter("comment", "approved")).toBe("approved");
    expect(verdictAfter("comment", null)).toBe("commented");
  });
});
