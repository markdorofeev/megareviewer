import { describe, expect, it } from "vitest";
import {
  createFixtureFetch,
  describePullRequestHistoryContract,
  type RecordedExchange,
  RecordingLogger,
} from "../../application/testing/index.ts";
import type { PullRequestRef } from "../../domain/review/index.ts";
import recorded from "./fixtures/pull-request-history.json" with { type: "json" };
import {
  MISSING_HEAD,
  pullRequestHistorySyntheticExchanges,
  userExchange,
  withoutActivityExchanges,
} from "./fixtures/pull-request-history.synthetic.ts";
import { createBitbucketPullRequestHistory } from "./index.ts";

const repo = { host: "bitbucket", owner: "atlassian", repo: "bitbucket-upload-file" } as const;
const pr: PullRequestRef = { repo, number: 26 };
/** Who approved #26, commented on #56 and requested changes on #36. */
const APPROVER = "{c3cbd4fd-2494-4a26-a4db-ea02e2cdb5ee}";
const COMMENTER = "{7a306388-779b-42b4-a247-58e7ee941e84}";
const REQUESTER = "{2d3ed9e1-f406-4604-bab1-0900a0fa9ceb}";
const HEAD = "b467819f28a4ca3cfbbdb889bd1bc7ba6918522d";
const BASE = "9c2e7d9655b6ac495e905c8e20c933c8e45fa962";

const historyAs = (uuid: string, extra: readonly RecordedExchange[] = []) => {
  const logger = new RecordingLogger();
  const history = createBitbucketPullRequestHistory({
    username: "lee",
    password: "token",
    workspace: null,
    logger,
    fetch: createFixtureFetch([
      userExchange(uuid),
      ...extra,
      ...recorded,
      ...pullRequestHistorySyntheticExchanges,
    ]),
  });
  return { history, logger };
};

describePullRequestHistoryContract("bitbucket", () => ({
  history: () => historyAs(APPROVER).history,
  reviewed: pr,
  lastReview: { headSha: HEAD, at: "2024-11-21T10:55:45.687Z" },
  unreviewed: { ...pr, number: 25 },
  range: { base: BASE, head: HEAD },
  paths: [
    ".changes/next-release/patch-20241120112812901924.json",
    ".changes/next-release/patch-20241120112831338496.json",
    "bitbucket-pipelines.yml",
    "pipe/pipe.py",
    "test/test.py",
  ],
  missingHead: MISSING_HEAD,
  missing: { ...pr, number: 999999 },
}));

describe("createBitbucketPullRequestHistory", () => {
  it("finds the last review from a comment alone, at the push before it", async () => {
    const result = await historyAs(COMMENTER).history.lastReview({
      repo: { ...repo, repo: "trigger-pipeline" },
      number: 56,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        headSha: "061b34b52257cfbd8a485d2a83cc4bb7f6170351",
        at: "2024-05-08T10:32:17.867Z",
        source: "host",
      },
    });
  });

  it("finds it from a request for changes, with a commit only the fork has whole", async () => {
    const result = await historyAs(REQUESTER).history.lastReview({
      repo: { ...repo, repo: "aws-s3-deploy" },
      number: 36,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        headSha: "1afac4dbcc6e6b9d13afc50c9017e667f3a2b6e9",
        at: "2022-04-14T11:27:45.429Z",
        source: "host",
      },
    });
  });

  it("reads the commits' dates when the activity is refused", async () => {
    const { history, logger } = historyAs(APPROVER, withoutActivityExchanges(APPROVER));
    expect(await history.lastReview(pr)).toEqual({
      ok: true,
      value: { headSha: HEAD, at: "2024-11-21T10:55:45.687Z", source: "host" },
    });
    expect(logger.entries.map((entry) => entry.message)).toContain(
      "Couldn't read the pull request's activity; reading its commits' dates",
    );
  });
});
