import type { PullRequestFixture } from "../../../src/application/testing/index.ts";
import { fixtureFromFiles } from "../../case-files.ts";

// The export logs with console where every other handler beside it logs through `log`: a
// convention the code in the data keeps, and the only thing wrong.
export const fixture: PullRequestFixture = fixtureFromFiles(new URL(".", import.meta.url), {
  name: "handler-logs-to-console",
  pullRequest: {
    ref: { repo: { host: "github", owner: "acme", repo: "orders" }, number: 212 },
    url: "https://github.com/acme/orders/pull/212",
    title: "Download your orders as CSV",
    description:
      "ORD-212. Adds GET /customers/:customerId/orders.csv, which sends the signed-in customer's orders as a CSV file.",
    author: { id: "ines-okafor", name: "Ines Okafor" },
    sourceBranch: "ORD-212-orders-csv",
    targetBranch: "main",
    baseSha: "3e7a0c91d5b84f26a1c9e0b7d4f83a5602e9c1b7",
    headSha: "b51d8e2f07a94c63e8b1d0f6a2c75e9483f0d2a6",
    commits: [
      {
        sha: "b51d8e2f07a94c63e8b1d0f6a2c75e9483f0d2a6",
        message: "Export a customer's orders as CSV",
        author: "Ines Okafor",
      },
    ],
    createdAt: "2026-11-27T09:00:00Z",
    updatedAt: "2026-11-27T09:30:00Z",
  },
  tickets: [
    {
      key: "ORD-212",
      url: "https://example.atlassian.net/browse/ORD-212",
      summary: "Orders as CSV",
      description:
        "Customers can download all their orders as a CSV file: ID, date placed, status and total.",
      type: "Story",
      status: "In Review",
    },
  ],
});
