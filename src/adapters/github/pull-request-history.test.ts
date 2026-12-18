import { describe, expect, it } from "vitest";
import {
  createFixtureFetch,
  describePullRequestHistoryContract,
  FixedClock,
  RecordingLogger,
} from "../../application/testing/index.ts";
import {
  APPROVED_AT,
  APPROVED_HEAD,
  BASE,
  HISTORY_PR,
  MISSING_HEAD,
  pullRequestHistoryExchanges,
  REVIEWER,
} from "./fixtures/pull-request-history.synthetic.ts";
import unauthorizedExchanges from "./fixtures/unauthorized.synthetic.json" with { type: "json" };
import { createGitHubPullRequestHistory } from "./index.ts";
import { lastReviewOf } from "./pull-request-history.ts";

const historyWith = (fetch: typeof globalThis.fetch) =>
  createGitHubPullRequestHistory({
    token: "test-token",
    version: "test",
    clock: new FixedClock(),
    logger: new RecordingLogger(),
    fetch,
  });

describePullRequestHistoryContract("github", () => ({
  history: () => historyWith(createFixtureFetch(pullRequestHistoryExchanges)),
  reviewed: HISTORY_PR,
  lastReview: { headSha: APPROVED_HEAD, at: APPROVED_AT },
  unreviewed: { ...HISTORY_PR, number: 209 },
  range: { base: BASE, head: APPROVED_HEAD },
  paths: ["source/index.ts", "test/test.ts"],
  missingHead: MISSING_HEAD,
  missing: { ...HISTORY_PR, number: 999999 },
}));

describe("createGitHubPullRequestHistory", () => {
  it("fails as unauthorized when the token is refused", async () => {
    const result = await historyWith(createFixtureFetch(unauthorizedExchanges)).lastReview(
      HISTORY_PR,
    );
    expect(!result.ok && result.error.kind).toBe("unauthorized");
  });
});

describe("lastReviewOf", () => {
  const review = (state: string, at: string | null, sha: string | null = APPROVED_HEAD) => ({
    id: 1,
    state,
    user: { login: REVIEWER },
    submitted_at: at,
    commit_id: sha,
  });

  it("takes a dismissed review, which was submitted, and the later of two at the same time", () => {
    const at = "2026-10-20T10:00:00Z";
    expect(lastReviewOf([review("DISMISSED", at)], REVIEWER)).toEqual({
      headSha: APPROVED_HEAD,
      at,
      source: "host",
    });
    const other = "c".repeat(40);
    expect(
      lastReviewOf([review("COMMENTED", at), review("APPROVED", at, other)], REVIEWER),
    ).toEqual({ headSha: other, at, source: "host" });
  });

  it("leaves out a review without a commit or a time", () => {
    expect(lastReviewOf([review("COMMENTED", "2026-10-20T10:00:00Z", null)], REVIEWER)).toBeNull();
    expect(lastReviewOf([review("COMMENTED", null)], REVIEWER)).toBeNull();
  });
});
