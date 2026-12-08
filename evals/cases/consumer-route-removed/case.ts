import type { PullRequestFixture } from "../../../src/application/testing/index.ts";
import { fixtureFromFiles } from "../../case-files.ts";
import { ROUTE_REMOVED } from "../../code-search.ts";

export const fixture: PullRequestFixture = fixtureFromFiles(new URL(".", import.meta.url), {
  name: "consumer-route-removed",
  pullRequest: {
    ref: { repo: { host: "github", owner: "acme", repo: "accounts" }, number: 88 },
    url: "https://github.com/acme/accounts/pull/88",
    title: "Remove the avatar endpoint",
    description:
      "Removes GET /users/:id/avatar: GET /users/:id has had `avatarUrl` for a while, and the web app reads it from there now.",
    author: { id: "rae-lind", name: "Rae Lind" },
    sourceBranch: "remove-avatar-endpoint",
    targetBranch: "main",
    baseSha: "4b1f0c9e2d8a7c6b5e4f3a2d1c0b9a8f7e6d5c4b",
    headSha: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
    commits: [
      {
        sha: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d",
        message: "Remove the avatar endpoint",
        author: "Rae Lind",
      },
    ],
    createdAt: "2026-12-08T10:00:00Z",
    updatedAt: "2026-12-08T10:15:00Z",
  },
  tickets: [],
});

/** What the reviewer's other repositories give for any query. */
export const codeSearch = ROUTE_REMOVED;
