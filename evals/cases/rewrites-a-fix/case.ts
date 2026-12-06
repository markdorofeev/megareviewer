import type { PullRequestFixture } from "../../../src/application/testing/index.ts";
import { fixtureFromFiles } from "../../case-files.ts";

export { paymentsHistory as lineHistory } from "../payments-history.ts";

export const fixture: PullRequestFixture = fixtureFromFiles(new URL(".", import.meta.url), {
  name: "rewrites-a-fix",
  pullRequest: {
    ref: { repo: { host: "github", owner: "acme", repo: "shop" }, number: 324 },
    url: "https://github.com/acme/shop/pull/324",
    title: "Count charges a retried checkout reuses",
    description:
      "SHOP-322. Counts each checkout whose charge comes from the charge store instead of the gateway, so we can size the retries the mobile app sends.",
    author: { id: "sam-osei", name: "Sam Osei" },
    sourceBranch: "feature/SHOP-322-count-reused-charges",
    targetBranch: "main",
    baseSha: "c336a2ac3592ea9f8403db507b9a072de6406dc9",
    headSha: "c72d79f74c570ea4090e3f82ca537ca17512f868",
    commits: [
      {
        sha: "c72d79f74c570ea4090e3f82ca537ca17512f868",
        message: "Count charges a retried checkout reuses",
        author: "Sam Osei",
      },
    ],
    createdAt: "2026-11-26T14:00:00Z",
    updatedAt: "2026-11-26T14:20:00Z",
  },
  tickets: [
    {
      key: "SHOP-322",
      url: "https://example.atlassian.net/browse/SHOP-322",
      summary: "Measure how often checkout retries reach charging",
      description:
        "We think the mobile app retries checkout more than it should. Count how often a checkout reaches charging for an order that's already charged.",
      type: "Task",
      status: "In Review",
    },
  ],
});
