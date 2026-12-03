import { describe, expect, it } from "vitest";
import {
  type BarState,
  barButtons,
  menuLabel,
  OWN_PR,
  submittedLabel,
  verdictAfter,
} from "./header-buttons.ts";

const state = (overrides: Partial<BarState> = {}): BarState => ({
  aiDone: false,
  running: false,
  pending: 0,
  isAuthor: false,
  stale: false,
  verdict: null,
  unseen: false,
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

  it("keeps Approve in outline until the reviewer has gone to every open finding", () => {
    expect(submit({ aiDone: true, unseen: true })).toMatchObject({
      main: "approve",
      filled: false,
    });
    expect(submit({ aiDone: true, unseen: true, pending: 1 })?.filled).toBe(true);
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

describe("submittedLabel", () => {
  it("says what the review sent, and the comments that went with it", () => {
    expect(submittedLabel("approve", 0)).toBe("Approved");
    expect(submittedLabel("comment", 1)).toBe("Commented · 1 comment posted");
    expect(submittedLabel("request_changes", 2)).toBe("Changes requested · 2 comments posted");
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
