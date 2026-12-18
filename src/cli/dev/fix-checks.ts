import { FakeFixChecker, fixtureReviewers } from "../../application/testing/index.ts";
import type { HostUser, ReviewThread } from "../../domain/review/index.ts";
import { ok } from "../../domain/shared/index.ts";

const RECEIPTS = "src/services/receipts.ts";
const CONFIG = "config/app.yaml";
const ORDERS = "src/routes/orders.ts";

const thread = (
  id: string,
  path: string,
  line: number,
  body: string,
  author: HostUser = fixtureReviewers.github,
): ReviewThread => ({
  id,
  path,
  side: "new",
  line,
  startLine: null,
  originalLine: line,
  resolved: false,
  resolvedBy: null,
  outdated: false,
  can: { reply: true, resolve: true },
  comments: [
    { id: `${id}_1`, author, body, createdAt: "2026-10-20T08:00:00Z", originalCommit: null },
  ],
});

/**
 * Three threads the fixture's reviewer started on small-feature, on lines of its diff after
 * smallFeaturePushed: the receipts' TTL, which the push changed, the rate limit and the receipt
 * route's charset, which it didn't.
 */
export const reviewerThreads: readonly ReviewThread[] = [
  thread("PRRT_mine_ttl", RECEIPTS, 4, "An hour is long for a receipt a refund changes."),
  thread("PRRT_mine_rate", CONFIG, 13, "600 a minute is ten times the limit for everyone."),
  thread("PRRT_mine_charset", ORDERS, 39, "Say the charset, and send it as a download."),
];

/**
 * The fake model's fix check: the TTL's thread addressed on the push's line, the route's partly,
 * the rate limit's not addressed. Held, its calls wait until their file's are released.
 */
export const fakeFixChecker = (): FakeFixChecker => {
  const checker = new FakeFixChecker({ transcripts: true });
  checker.scriptFor(
    RECEIPTS,
    ok({
      verdict: "addressed",
      reason: "RECEIPT_TTL_MS is half an hour now.",
      lines: [{ path: RECEIPTS, side: "new", startLine: 4, line: 4 }],
    }),
  );
  checker.scriptFor(
    ORDERS,
    ok({
      verdict: "partly",
      reason: "The route says the charset but still sends the receipt inline.",
      lines: [{ path: ORDERS, side: "new", startLine: 39, line: 39 }],
    }),
  );
  checker.scriptFor(
    CONFIG,
    ok({
      verdict: "not-addressed",
      reason: "perMinute is still 600.",
      lines: [{ path: CONFIG, side: "new", startLine: 13, line: 13 }],
    }),
  );
  return checker;
};
