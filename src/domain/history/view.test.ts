import { describe, expect, it } from "vitest";
import { HunkId } from "../diff/index.ts";
import type { RepoRef } from "../review/index.ts";
import { commitUrl, type LineHistory, lineHistoryView, TicketKey } from "./index.ts";

const repo: RepoRef = { host: "github", owner: "acme", repo: "shop" };
const sha = (digit: string) => digit.repeat(40);
const hunkId = HunkId.parse("h_0000000000000001");
const key = (text: string) => TicketKey.parse(text);
const at = "2026-12-01T10:00:00.000Z";
const SITE = "https://example.atlassian.net";

const history: LineHistory = {
  read: {
    state: "read",
    checkout: { folder: "/code/shop", baseCommit: sha("f") },
    gitMs: 1,
    gitProcesses: 2,
    jiraMs: 3,
    jiraRequests: 1,
  },
  origins: [{ hunkId, range: { first: 1, last: 2 }, commit: sha("a") }],
  changes: [{ hunkId, position: 0, commit: sha("b") }],
  pastChanges: new Map([
    [
      sha("a"),
      {
        repository: repo,
        commit: sha("a"),
        mergedAt: at,
        pullRequest: 812,
        subject: "PAY-41: Skip the charge",
        ticketKeys: [key("PAY-41"), key("PAY-9")],
      },
    ],
    [
      sha("b"),
      {
        repository: repo,
        commit: sha("b"),
        mergedAt: at,
        pullRequest: null,
        subject: "Retry on timeout",
        ticketKeys: [],
      },
    ],
  ]),
  tickets: new Map([
    [
      key("PAY-41"),
      { found: true, key: key("PAY-41"), summary: "Charged twice", type: "Bug", fetchedAt: at },
    ],
    [key("PAY-9"), { found: false, key: key("PAY-9"), refusal: "Not there", fetchedAt: at }],
  ]),
};

describe("commitUrl", () => {
  it("is the host's page for the commit", () => {
    expect(commitUrl(repo, sha("a"))).toBe(`https://github.com/acme/shop/commit/${sha("a")}`);
    expect(commitUrl({ ...repo, host: "bitbucket" }, sha("a"))).toBe(
      `https://bitbucket.org/acme/shop/commits/${sha("a")}`,
    );
  });
});

describe("lineHistoryView", () => {
  it("counts what was read, names the types and refusals, and the commits the findings cite", () => {
    const view = lineHistoryView(
      history,
      null,
      [sha("a"), sha("b"), sha("a"), sha("c")],
      repo,
      SITE,
    );
    expect(view.counts).toEqual({
      hunks: 1,
      pastChanges: 2,
      tickets: 2,
      ticketsFromJira: 1,
      fixes: 0,
    });
    expect(view.ticketTypes).toEqual(["Bug"]);
    expect(view.refusals).toEqual([{ key: "PAY-9", message: "Not there" }]);
    expect(view.given).toBeNull();
    expect(view.cited).toEqual({
      [sha("a")]: {
        commit: sha("a"),
        commitUrl: commitUrl(repo, sha("a")),
        ticket: { key: "PAY-41", url: `${SITE}/browse/PAY-41` },
        summary: "Charged twice",
      },
      [sha("b")]: {
        commit: sha("b"),
        commitUrl: commitUrl(repo, sha("b")),
        ticket: null,
        summary: "Retry on timeout",
      },
    });
    expect(lineHistoryView(history, null, [sha("a")], repo, null).cited[sha("a")]?.ticket).toEqual({
      key: "PAY-41",
      url: null,
    });
  });

  it("says what the run was given, numbered as its block was", () => {
    const view = lineHistoryView(
      history,
      {
        given: true,
        bytes: 300,
        block: {
          pastChanges: [
            {
              commit: sha("a"),
              merged: "2026-12",
              pullRequest: 812,
              tickets: [{ key: key("PAY-41"), type: "Bug", summary: "Charged twice" }],
              summary: null,
            },
            {
              commit: sha("b"),
              merged: "2026-12",
              pullRequest: null,
              tickets: [],
              summary: "Retry",
            },
          ],
          hunks: [],
          rangesCut: 1,
          pastChangesCut: 0,
        },
      },
      [],
      repo,
      SITE,
    );
    expect(view.given).toEqual({
      given: true,
      bytes: 300,
      rangesCut: 1,
      pastChangesCut: 0,
      pastChanges: [
        {
          ref: "h1",
          commit: sha("a"),
          pullRequest: 812,
          tickets: [{ key: "PAY-41", type: "Bug" }],
          summary: "Charged twice",
        },
        { ref: "h2", commit: sha("b"), pullRequest: null, tickets: [], summary: "Retry" },
      ],
    });
    expect(lineHistoryView(null, { given: false, why: "not-in" }, [sha("a")], repo, SITE)).toEqual({
      read: null,
      counts: null,
      ticketTypes: [],
      refusals: [],
      given: { given: false, why: "not-in" },
      cited: {},
    });
    expect(
      lineHistoryView(
        { ...history, read: { state: "none", gap: "no-clone", folder: null } },
        null,
        [],
        repo,
        SITE,
      ).counts,
    ).toBeNull();
  });
});
