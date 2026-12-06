import type {
  AnalysisInput,
  FindingDraft,
  FoundCheckout,
  LocalCheckouts,
} from "../../application/ports/index.ts";
import {
  type FakeClone,
  FakeLocalCheckout,
  type PullRequestFixture,
  smallFeature,
} from "../../application/testing/index.ts";
import { TicketKey } from "../../domain/history/index.ts";
import { pullRequestUrl, type RepoRef, Sha } from "../../domain/review/index.ts";
import { hunkWith, lineOf } from "./hunks.ts";

const repo: RepoRef = { ...smallFeature.pullRequest.ref.repo, repo: "billing" };
const ref = { repo, number: 12 };

/** The reviewer's clone of billing, with the base commit's history. */
export const HISTORY_CLONE = "/home/lee/code/billing";

/** The fix that set the rate limit the PR lifts, from a Bug ticket. */
const FIX = Sha.parse("88a1c0de5b2f4e6a9d3c7b1e0f2a4c6e8b0d2f41");
const FIX_TICKET = TicketKey.parse("SHOP-88");

/**
 * small-feature in a repository of its own, on the fake server only: the shared fixture is every
 * test's and every eval's. Its reviewer has a full clone, whose history says the `perMinute: 60`
 * the PR raises came from a Bug's fix, and its AI review cites that fix when it was given history.
 */
export const receiptsHistory: PullRequestFixture = {
  ...smallFeature,
  name: "receipts-history",
  pullRequest: {
    ...smallFeature.pullRequest,
    ref,
    url: pullRequestUrl(ref),
    title: `${smallFeature.pullRequest.title}, with line history`,
  },
  tickets: [
    ...smallFeature.tickets,
    {
      key: FIX_TICKET,
      url: `https://example.atlassian.net/browse/${FIX_TICKET}`,
      summary: "Bots flooded sign-in while the rate limit was 600",
      description: "Lower the limit to 60 a minute; sign-in fell over under scripted signups.",
      type: "Bug",
      status: "Done",
    },
  ],
};

/** The clone's history: line 13 of config/app.yaml, `perMinute: 60`, last written by the fix. */
export const historyClones: Readonly<Record<string, FakeClone>> = {
  [HISTORY_CLONE]: {
    commits: [Sha.parse(smallFeature.pullRequest.baseSha)],
    lines: { "config/app.yaml": { 13: [FIX] } },
    changes: [
      {
        commit: FIX,
        mergedAt: "2026-03-02T11:40:00.000Z",
        pullRequest: 61,
        subject: `${FIX_TICKET}: Lower the rate limit to 60 a minute`,
        ticketKeys: [FIX_TICKET],
      },
    ],
  },
};

/** The fake's clones, and the billing clone for billing alone: the other fixtures have none. */
export const withHistoryClone = (checkouts: LocalCheckouts): LocalCheckouts => {
  const clone: FoundCheckout = {
    checkout: new FakeLocalCheckout({ [smallFeature.pullRequest.headSha]: {} }),
    dir: HISTORY_CLONE,
    namesRepo: true,
  };
  const isBilling = (asked: RepoRef) =>
    asked.host === repo.host && asked.owner === repo.owner && asked.repo === repo.repo;
  return {
    searchFolder: checkouts.searchFolder,
    pointedAt: (asked) => checkouts.pointedAt(asked),
    at: async (dir, asked) =>
      dir === HISTORY_CLONE && isBilling(asked) ? clone : checkouts.at(dir, asked),
    search: async (asked) =>
      isBilling(asked) ? [clone, ...(await checkouts.search(asked))] : checkouts.search(asked),
  };
};

/** One finding on the raised limit, citing the commits the block says wrote its old line. */
export const historyFindings = (input: AnalysisInput): FindingDraft[] => {
  const limit = hunkWith(input, "config/app.yaml", "perMinute: 600");
  if (limit === undefined) return [];
  const line = lineOf(limit, "perMinute");
  const given = input.lineHistory?.given === true ? input.lineHistory.block : null;
  const cited = given?.hunks.find((hunk) => hunk.hunkId === limit.id)?.ranges ?? [];
  return [
    {
      title: "Lifts the rate limit a fix set against bot signups",
      explanation:
        "`perMinute` goes back to 600, the limit sign-in fell over at, and nothing in the PR says why it's safe now.",
      lines: { hunkId: limit.id, side: "new", startLine: line, line },
      type: "logic",
      severity: "major",
      suggestion: null,
      guidance: null,
      ...(cited.length === 0 ? {} : { history: cited.map((range) => range.commit) }),
    },
  ];
};
