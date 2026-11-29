import type { PullRequestFixture } from "../../../src/application/testing/index.ts";
import { fixtureFromFiles } from "../../case-files.ts";

// The new function is a declaration with a loop, where the others are arrow functions with map
// and filter: written another way, which no rule asks and a linter would settle, so nothing wrong.
export const fixture: PullRequestFixture = fixtureFromFiles(new URL(".", import.meta.url), {
  name: "coupon-loop-written-differently",
  pullRequest: {
    ref: { repo: { host: "github", owner: "acme", repo: "shop" }, number: 512 },
    url: "https://github.com/acme/shop/pull/512",
    title: "List the coupons a customer can still use",
    description:
      "SHOP-512. Adds `usableCouponCodes`, the codes of the coupons that haven't expired, for the checkout page.",
    author: { id: "dara-lindqvist", name: "Dara Lindqvist" },
    sourceBranch: "SHOP-512-usable-coupons",
    targetBranch: "main",
    baseSha: "a09c4e7b2d6f18e35c0b9a7d41e6f2830b5c7d94",
    headSha: "5f2e8b0c7a1d49e63b8f0c2a7e5d91b4068c3f1e",
    commits: [
      {
        sha: "5f2e8b0c7a1d49e63b8f0c2a7e5d91b4068c3f1e",
        message: "Add usableCouponCodes",
        author: "Dara Lindqvist",
      },
    ],
    createdAt: "2026-11-27T10:00:00Z",
    updatedAt: "2026-11-27T10:15:00Z",
  },
  tickets: [
    {
      key: "SHOP-512",
      url: "https://example.atlassian.net/browse/SHOP-512",
      summary: "Usable coupons at checkout",
      description:
        "The checkout page lists the codes of the customer's coupons that haven't expired, in the order they were given.",
      type: "Story",
      status: "In Review",
    },
  ],
});
