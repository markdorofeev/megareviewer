import { beforeEach, describe, expect, it } from "vitest";
import { HunkId } from "../../../domain/diff/index.ts";
import {
  type LineHistoryRead,
  type PastChange,
  TicketKey,
  type TicketSummary,
} from "../../../domain/history/index.ts";
import type { AnalysisId, RepoRef } from "../../../domain/review/index.ts";
import type { LineHistoryStore } from "../../ports/index.ts";

/** A store, and an analysis of `repo` it can keep history for. */
export interface LineHistoryStoreContractSetup {
  readonly store: LineHistoryStore;
  readonly analysisId: AnalysisId;
  readonly repo: RepoRef;
}

const SITE = "https://example.atlassian.net";
const at = "2026-12-01T10:00:00.000Z";
const sha = (digit: string) => digit.repeat(40);
const hunk = HunkId.parse("h_0000000000000001");
const key = (text: string) => TicketKey.parse(text);

export const describeLineHistoryStoreContract = (
  name: string,
  setup: () => Promise<LineHistoryStoreContractSetup>,
): void => {
  describe(`LineHistoryStore contract: ${name}`, () => {
    let store: LineHistoryStore;
    let analysisId: AnalysisId;
    let repo: RepoRef;
    beforeEach(async () => {
      ({ store, analysisId, repo } = await setup());
    });

    const change = (commit: string, keys: readonly string[] = []): PastChange => ({
      repository: repo,
      commit,
      mergedAt: "2025-03-14T09:00:00.000Z",
      pullRequest: 812,
      subject: "PAY-41: Skip the charge when the key was seen",
      ticketKeys: keys.map(key),
    });
    const read: LineHistoryRead = {
      state: "read",
      checkout: { folder: "/code/shop", baseCommit: sha("f") },
      gitMs: 412,
      gitProcesses: 22,
      jiraMs: 800,
      jiraRequests: 1,
    };
    const found: TicketSummary = {
      found: true,
      key: key("PAY-41"),
      summary: "Customers charged twice on retry",
      type: "Bug",
      fetchedAt: at,
    };
    const refused: TicketSummary = {
      found: false,
      key: key("PAY-9"),
      refusal: "Issue does not exist or you do not have permission to see it.",
      fetchedAt: at,
    };

    it("knows the past changes saved, with their tickets in order, and no others", async () => {
      await store.savePastChanges([change(sha("a"), ["PAY-41", "PAY-9"]), change(sha("b"))]);
      expect(await store.pastChanges(repo, [sha("a"), sha("c")])).toEqual([
        change(sha("a"), ["PAY-41", "PAY-9"]),
      ]);
      const other = { ...repo, repo: `${repo.repo}-fork` };
      expect(await store.pastChanges(other, [sha("a")])).toEqual([]);
    });

    it("keeps a ticket's answer by site, found or refused, the latest winning", async () => {
      await store.saveTicketSummaries(SITE, [found, refused]);
      expect(
        (await store.ticketSummaries(SITE, [key("PAY-41"), key("PAY-9"), key("PAY-1")])).sort(
          (a, b) => a.key.localeCompare(b.key),
        ),
      ).toEqual([found, refused]);
      expect(await store.ticketSummaries("https://other.atlassian.net", [key("PAY-41")])).toEqual(
        [],
      );
      const later = { ...found, summary: "Charged twice", fetchedAt: "2026-12-09T10:00:00.000Z" };
      await store.saveTicketSummaries(SITE, [later]);
      expect(await store.ticketSummaries(SITE, [key("PAY-41")])).toEqual([later]);
    });

    it("has no history for an analysis before it's read", async () => {
      expect(await store.load(analysisId, SITE)).toBeNull();
    });

    it("loads an analysis's history with its past changes and the site's tickets", async () => {
      await store.savePastChanges([change(sha("a"), ["PAY-41"]), change(sha("b"))]);
      await store.saveTicketSummaries(SITE, [found]);
      const origins = [{ hunkId: hunk, range: { first: 40, last: 48 }, commit: sha("a") }];
      const changes = [
        { hunkId: hunk, position: 0, commit: sha("b") },
        { hunkId: hunk, position: 1, commit: sha("a") },
      ];
      await store.save(analysisId, read, origins, changes);
      const loaded = await store.load(analysisId, SITE);
      expect(loaded?.read).toEqual(read);
      expect(loaded?.origins).toEqual(origins);
      expect(loaded?.changes).toEqual(changes);
      expect(loaded?.pastChanges.get(sha("a"))).toEqual(change(sha("a"), ["PAY-41"]));
      expect(loaded?.pastChanges.size).toBe(2);
      expect(loaded?.tickets.get(key("PAY-41"))).toEqual(found);
      expect((await store.load(analysisId, null))?.tickets.size).toBe(0);
    });

    it("replaces what an analysis had, and keeps why there was none", async () => {
      await store.save(
        analysisId,
        read,
        [{ hunkId: hunk, range: { first: 1, last: 2 }, commit: sha("a") }],
        [],
      );
      await store.save(
        analysisId,
        { state: "none", gap: "shallow-clone", folder: "/code/shop" },
        [],
        [],
      );
      expect(await store.load(analysisId, SITE)).toEqual({
        read: { state: "none", gap: "shallow-clone", folder: "/code/shop" },
        origins: [],
        changes: [],
        pastChanges: new Map(),
        tickets: new Map(),
      });
    });
  });
};
