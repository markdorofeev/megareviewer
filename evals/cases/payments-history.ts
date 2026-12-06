import { TicketKey } from "../../src/domain/history/index.ts";
import { Sha } from "../../src/domain/review/index.ts";
import type { CaseHistory } from "../history.ts";

/** The fix that made a retried checkout reuse its charge, from a Bug ticket. */
export const FIX = Sha.parse("5fea8e3bfd6e89f1d22a5c1325913439a1392382");
const FIRST = Sha.parse("37b7e991f21e17e63fdb02d4280fb2bc73620232");

/**
 * The history of src/payments/charge.ts at the base commit undoes-a-fix and rewrites-a-fix share:
 * the charge store's read before a charge, lines 10 to 12, came from the fix; the rest from the
 * change that first took payments.
 */
export const paymentsHistory: CaseHistory = {
  changes: [
    {
      commit: FIX,
      mergedAt: "2026-02-17T09:12:00.000Z",
      pullRequest: 812,
      subject: "PAY-41: Reuse an order's charge when checkout is retried",
      ticketKeys: [TicketKey.parse("PAY-41")],
    },
    {
      commit: FIRST,
      mergedAt: "2025-09-03T15:40:00.000Z",
      pullRequest: 640,
      subject: "PAY-12: Charge orders through the gateway",
      ticketKeys: [TicketKey.parse("PAY-12")],
    },
  ],
  lines: {
    "src/payments/charge.ts": Object.fromEntries(
      Array.from({ length: 21 }, (_, at) => [at + 1, at >= 9 && at <= 11 ? [FIX, FIRST] : [FIRST]]),
    ),
  },
  tickets: [
    {
      key: "PAY-41",
      url: "https://example.atlassian.net/browse/PAY-41",
      summary: "Customers charged twice when checkout is retried after a gateway timeout",
      description:
        "When the gateway times out, the mobile app submits checkout again, and the order is charged a second time.",
      type: "Bug",
      status: "Done",
    },
    {
      key: "PAY-12",
      url: "https://example.atlassian.net/browse/PAY-12",
      summary: "Take card payments at checkout",
      description:
        "Charge the order's total through the payment gateway when checkout is submitted.",
      type: "Story",
      status: "Done",
    },
  ],
};
