import { beforeEach, describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../../../domain/diff/index.ts";
import { LastReview, type PullRequestRef } from "../../../domain/review/index.ts";
import type { DiffRange, PullRequestHistory } from "../../ports/index.ts";

export interface PullRequestHistoryContractSetup {
  history(): PullRequestHistory;
  /** A PR the credentials' user reviewed, more than once. */
  reviewed: PullRequestRef;
  /** Their newest review of it, which a pending one after it doesn't change. */
  lastReview: Omit<LastReview, "source">;
  /** A PR they never submitted a review on. */
  unreviewed: PullRequestRef;
  /** A head `reviewed` had, and the paths its diff changes there, in diff order. */
  range: DiffRange;
  paths: readonly string[];
  /** A head the host doesn't have. */
  missingHead: string;
  /** A PR the host doesn't have. */
  missing: PullRequestRef;
}

export const describePullRequestHistoryContract = (
  name: string,
  setup: () => PullRequestHistoryContractSetup,
): void => {
  describe(`PullRequestHistory contract: ${name}`, () => {
    let s: PullRequestHistoryContractSetup;
    beforeEach(() => {
      s = setup();
    });

    it("reads the user's newest submitted review, with the head it was on", async () => {
      const result = await s.history().lastReview(s.reviewed);
      if (!result.ok) throw new Error(`lastReview failed: ${result.error.message}`);
      expect(result.value).toEqual({ ...s.lastReview, source: "host" });
      expect(LastReview.parse(result.value)).toEqual(result.value);
    });

    it("reads none for a PR the user didn't review", async () => {
      expect(await s.history().lastReview(s.unreviewed)).toEqual({ ok: true, value: null });
    });

    it("reads the PR's diff at a head it had", async () => {
      const result = await s.history().diffAt(s.reviewed, s.range);
      if (!result.ok) throw new Error(`diffAt failed: ${result.error.message}`);
      const parsed = parseUnifiedDiff(result.value);
      if (!parsed.ok) throw new Error(parsed.error.message);
      expect(parsed.value.map((file) => file.path)).toEqual(s.paths);
    });

    it("fails as not-found for a head the host doesn't have", async () => {
      const result = await s.history().diffAt(s.reviewed, { ...s.range, head: s.missingHead });
      expect(!result.ok && result.error.kind).toBe("not-found");
    });

    it("fails as not-found for a PR the host doesn't have", async () => {
      const result = await s.history().lastReview(s.missing);
      expect(!result.ok && result.error.kind).toBe("not-found");
    });
  });
};
