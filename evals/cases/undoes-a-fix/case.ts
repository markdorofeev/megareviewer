import type { PullRequestFixture } from "../../../src/application/testing/index.ts";
import { fixtureFromFiles } from "../../case-files.ts";

export { paymentsHistory as lineHistory } from "../payments-history.ts";

export const fixture: PullRequestFixture = fixtureFromFiles(new URL(".", import.meta.url), {
  name: "undoes-a-fix",
  pullRequest: {
    ref: { repo: { host: "github", owner: "acme", repo: "shop" }, number: 318 },
    url: "https://github.com/acme/shop/pull/318",
    title: "Drop the charge store read before charging",
    description:
      "SHOP-310. Checkout is over its latency budget, and profiling puts a third of `chargeOrder`'s time in the charge store's read before every charge. This drops the read; the charge is still saved once it's made.",
    author: { id: "sam-osei", name: "Sam Osei" },
    sourceBranch: "feature/SHOP-310-faster-checkout",
    targetBranch: "main",
    baseSha: "c336a2ac3592ea9f8403db507b9a072de6406dc9",
    headSha: "83fa2d7c5284457fe448c41ab8dfa5edf98241bb",
    commits: [
      {
        sha: "83fa2d7c5284457fe448c41ab8dfa5edf98241bb",
        message: "Drop the charge store read before charging",
        author: "Sam Osei",
      },
    ],
    createdAt: "2026-11-24T10:00:00Z",
    updatedAt: "2026-11-24T10:30:00Z",
  },
  tickets: [
    {
      key: "SHOP-310",
      url: "https://example.atlassian.net/browse/SHOP-310",
      summary: "Bring checkout under 300 ms at p95",
      description: "Checkout's p95 is 410 ms. Find where the time goes and bring it under 300 ms.",
      type: "Task",
      status: "In Review",
    },
  ],
});
