import { beforeEach, describe, expect, it } from "vitest";
import {
  type Analysis,
  type AnalysisKey,
  analysisId,
  type Clarification,
  CommentKey,
  clarificationId,
  type FixCheck,
  PointId,
  type PointReview,
  PublicationId,
  type PublicationReceipt,
} from "../../../domain/review/index.ts";
import type { AnalysisStore, StoredPublication } from "../../ports/index.ts";
import { FixedClock } from "../fixed-clock.ts";
import { smallFeatureAnalysis } from "../fixtures/index.ts";

const analysisFor = (headSha: string, updatedAt: string): Analysis => {
  const key: AnalysisKey = { ...smallFeatureAnalysis.key, headSha };
  return { ...smallFeatureAnalysis, id: analysisId(key), key, updatedAt };
};

const a = analysisFor("a".repeat(40), "2026-10-21T10:00:00Z");
const b = analysisFor("b".repeat(40), "2026-10-21T12:00:00Z");
const c = analysisFor("c".repeat(40), "2026-10-21T11:00:00Z");

const review = (pointId: string, state: PointReview["state"]): PointReview => ({
  pointId: PointId.parse(pointId),
  state,
  updatedAt: "2026-10-21T10:05:00Z",
});

const clarification = (
  analysis: Analysis,
  pointId: string,
  order: number,
  changes: Partial<Clarification> = {},
): Clarification => ({
  id: clarificationId(analysis.id, PointId.parse(pointId), order),
  pointId: PointId.parse(pointId),
  order,
  question: `Question ${order} on ${pointId}`,
  answer: null,
  state: "answering",
  error: null,
  askedAt: "2026-10-21T10:06:00Z",
  endedAt: null,
  call: null,
  usage: null,
  ...changes,
});

const fixCheck = (threadId: string, head: string, changes: Partial<FixCheck> = {}): FixCheck => ({
  threadId,
  lastReviewHead: head.repeat(40),
  state: "checking",
  verdict: null,
  reason: null,
  lines: [],
  error: null,
  startedAt: "2026-10-21T10:06:00Z",
  endedAt: null,
  call: null,
  usage: null,
  ...changes,
});

const summaryKey = CommentKey.parse("summary");
const d3Key = CommentKey.parse("decision:d3");

const receipt: PublicationReceipt = {
  url: "https://github.com/acme/shop/pull/101#pullrequestreview-1",
  publishedAt: "2026-10-21T10:10:00Z",
  postedCommentIds: { [summaryKey]: "1", [d3Key]: "2" },
};
const first: StoredPublication = {
  number: 1,
  id: PublicationId.parse("00000000-0000-4000-8000-000000000001"),
  receipt,
};

export const describeAnalysisStoreContract = (
  name: string,
  /** The store records its own posts at the clock's time. */
  createStore: (clock: FixedClock) => AnalysisStore | Promise<AnalysisStore>,
): void => {
  describe(`AnalysisStore contract: ${name}`, () => {
    let store: AnalysisStore;
    let clock: FixedClock;
    beforeEach(async () => {
      clock = new FixedClock("2026-10-21T10:00:00.000Z");
      store = await createStore(clock);
    });

    it("starts empty", async () => {
      expect(await store.getAnalysis(a.id)).toBeNull();
      expect(await store.findByKey(a.key)).toBeNull();
      expect(await store.listRecent(10)).toEqual([]);
      expect(await store.listAnalyzedPullRequests(10)).toEqual([]);
      expect(await store.getPointReviews(a.id)).toEqual([]);
      expect([...(await store.getPostedComments(a.id, 1))]).toEqual([]);
      expect(await store.getPublications(a.id)).toEqual([]);
      expect(await store.getReviewActivity("2026-01-01T00:00:00Z")).toEqual({
        reviews: [],
        comments: [],
      });
    });

    it("reads a review, its comments but the summary, a reply and a comment posted now as activity", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.recordPostedComment(a.id, 1, summaryKey, "1");
      clock.advance(1000);
      await store.recordPostedComment(a.id, 1, d3Key, "2");
      await store.recordPublication(a.id, first);
      clock.advance(1000);
      await store.recordThreadPost(b.id, "reply");
      clock.advance(1000);
      await store.recordThreadPost(a.id, "comment");

      const activity = await store.getReviewActivity("2026-10-21T00:00:00Z");
      expect(activity.reviews).toEqual([
        { at: receipt.publishedAt, pullRequest: smallFeatureAnalysis.key.ref },
      ]);
      expect([...activity.comments].sort()).toEqual([
        "2026-10-21T10:00:01.000Z",
        "2026-10-21T10:00:02.000Z",
        "2026-10-21T10:00:03.000Z",
      ]);
    });

    it("reads nothing before since", async () => {
      await store.saveAnalysis(a);
      await store.recordPostedComment(a.id, 1, d3Key, "2");
      await store.recordPublication(a.id, first);
      await store.recordThreadPost(a.id, "reply");

      expect(await store.getReviewActivity("2026-10-21T10:10:00.001Z")).toEqual({
        reviews: [],
        comments: [],
      });
      expect((await store.getReviewActivity("2026-10-21T10:10:00Z")).reviews).toHaveLength(1);
    });

    it("counts a retried publish's comments once", async () => {
      await store.saveAnalysis(a);
      await store.recordPostedComment(a.id, 1, d3Key, "2");
      clock.advance(60_000);
      await store.recordPostedComment(a.id, 1, d3Key, "2");
      await store.recordPublication(a.id, first);

      expect((await store.getReviewActivity("2026-10-21T00:00:00Z")).comments).toHaveLength(1);
    });

    it("round-trips an analysis", async () => {
      await store.saveAnalysis(a);
      expect(await store.getAnalysis(a.id)).toEqual(a);
    });

    it("upserts an analysis by id", async () => {
      await store.saveAnalysis({ ...a, status: "running" });
      await store.saveAnalysis({ ...a, status: "failed", updatedAt: "2026-10-21T13:00:00Z" });

      expect((await store.getAnalysis(a.id))?.status).toBe("failed");
      expect(await store.listRecent(10)).toHaveLength(1);
    });

    it("finds an analysis by its key", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);

      expect((await store.findByKey(b.key))?.id).toBe(b.id);
      expect(await store.findByKey({ ...a.key, pipelineVersion: "other" })).toBeNull();
      expect(
        await store.findByKey({ ...a.key, ref: { ...a.key.ref, number: a.key.ref.number + 1 } }),
      ).toBeNull();
    });

    it("lists recent analyses, most recently updated first, up to the limit", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.saveAnalysis(c);

      expect((await store.listRecent(10)).map((analysis) => analysis.id)).toEqual([
        b.id,
        c.id,
        a.id,
      ]);
      expect((await store.listRecent(2)).map((analysis) => analysis.id)).toEqual([b.id, c.id]);
    });

    it("lists analyzed PRs once each, most recently analyzed first, up to the limit", async () => {
      const ref = smallFeatureAnalysis.key.ref;
      const other = { ...ref, number: ref.number + 1 };
      const otherKey: AnalysisKey = { ...a.key, ref: other };
      const onOther: Analysis = {
        ...a,
        id: analysisId(otherKey),
        key: otherKey,
        updatedAt: "2026-10-21T11:30:00Z",
      };
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.saveAnalysis(c);
      await store.saveAnalysis(onOther);

      // ref's latest analysis, b at 12:00, is newer than other's at 11:30.
      expect(await store.listAnalyzedPullRequests(10)).toEqual([ref, other]);
      expect(await store.listAnalyzedPullRequests(1)).toEqual([ref]);
    });

    it("lists a PR's analyses, most recently updated first, and no other PR's", async () => {
      const otherKey: AnalysisKey = { ...a.key, ref: { ...a.key.ref, number: 9_999 } };
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.saveAnalysis(c);
      await store.saveAnalysis({ ...a, id: analysisId(otherKey), key: otherKey });

      expect(await store.listAnalysisIds(a.key.ref)).toEqual([b.id, c.id, a.id]);
    });

    it("clears an analysis's point reviews, leaving other analyses' alone", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.savePointReview(a.id, review("f1", "dismissed"));
      await store.savePointReview(b.id, review("f1", "raised"));

      await store.clearPointReviews(a.id);

      expect(await store.getPointReviews(a.id)).toEqual([]);
      expect(await store.getPointReviews(b.id)).toEqual([review("f1", "raised")]);
    });

    it("upserts point reviews by point", async () => {
      await store.saveAnalysis(a);
      await store.savePointReview(a.id, review("f1", "dismissed"));
      await store.savePointReview(a.id, review("r:h_0123456789abcdef", "raised"));
      await store.savePointReview(a.id, review("f1", "raised"));

      const reviews = await store.getPointReviews(a.id);
      expect([...reviews].sort((x, y) => (x.pointId < y.pointId ? -1 : 1))).toEqual([
        review("f1", "raised"),
        review("r:h_0123456789abcdef", "raised"),
      ]);
    });

    it("keeps clarifications by point and order, upserted by ID, apart for each analysis", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.saveClarification(a.id, clarification(a, "m1", 1));
      await store.saveClarification(a.id, clarification(a, "f1", 2));
      await store.saveClarification(a.id, clarification(a, "f1", 1));
      await store.saveClarification(b.id, clarification(b, "f1", 1));
      const answered = clarification(a, "f1", 1, {
        state: "answered",
        answer: 'It\'s "handled" ✓',
        endedAt: "2026-10-21T10:06:04Z",
        call: {
          pass: "clarification",
          attempt: 1,
          startedAt: "2026-10-21T10:06:00Z",
          durationMs: 4_000,
          outcome: "ok",
          problems: [],
          error: null,
          reads: [],
          transcript: "clarification-1-1792577160000",
        },
        usage: {
          pass: "clarification",
          inputTokens: 3,
          cacheReadTokens: 5_815,
          cacheWriteTokens: 916,
          outputTokens: 120,
          costUsd: 0.007,
          billing: "plan",
        },
      });
      await store.saveClarification(a.id, answered);

      expect(await store.getClarifications(a.id)).toEqual([
        answered,
        clarification(a, "f1", 2),
        clarification(a, "m1", 1),
      ]);
      await store.clearClarifications(a.id);
      expect(await store.getClarifications(a.id)).toEqual([]);
      expect(await store.getClarifications(b.id)).toEqual([clarification(b, "f1", 1)]);
    });

    it("fails the clarifications still answering, and only those", async () => {
      await store.saveAnalysis(a);
      const done = clarification(a, "f1", 1, { state: "answered", answer: "Yes" });
      await store.saveClarification(a.id, done);
      await store.saveClarification(a.id, clarification(a, "f1", 2));
      expect(await store.failAnsweringClarifications("2026-10-21T11:00:00Z", "Stopped")).toBe(1);
      expect(await store.getClarifications(a.id)).toEqual([
        done,
        clarification(a, "f1", 2, {
          state: "failed",
          error: "Stopped",
          endedAt: "2026-10-21T11:00:00Z",
        }),
      ]);
    });

    it("keeps fix checks by last review and thread, upserted, apart for each analysis", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.saveFixCheck(a.id, fixCheck("T2", "d"));
      await store.saveFixCheck(a.id, fixCheck("T1", "d"));
      await store.saveFixCheck(a.id, fixCheck("T1", "e"));
      await store.saveFixCheck(b.id, fixCheck("T1", "d"));
      const done = fixCheck("T1", "d", {
        state: "done",
        verdict: "partly",
        reason: 'Checks "amount" ✓ but not the currency',
        lines: [{ path: "src/charge.ts", side: "new", startLine: 2, line: 4 }],
        endedAt: "2026-10-21T10:06:04Z",
        call: {
          pass: "fix-check",
          attempt: 1,
          startedAt: "2026-10-21T10:06:00Z",
          durationMs: 4_000,
          outcome: "ok",
          problems: ["Dropped src/a.ts:9 (new): not in the changes since the last review"],
          error: null,
          reads: [],
        },
        usage: {
          pass: "fix-check",
          inputTokens: 40,
          cacheReadTokens: 3_200,
          cacheWriteTokens: 0,
          outputTokens: 30,
          costUsd: 0.001,
          billing: "plan",
        },
      });
      await store.saveFixCheck(a.id, done);

      expect(await store.getFixChecks(a.id, "d".repeat(40))).toEqual([done, fixCheck("T2", "d")]);
      expect(await store.getFixChecks(a.id, "e".repeat(40))).toEqual([fixCheck("T1", "e")]);
      expect(await store.getFixChecks(b.id, "d".repeat(40))).toEqual([fixCheck("T1", "d")]);
      expect(await store.getFixChecks(c.id, "d".repeat(40))).toEqual([]);
      expect(await store.getFixChecks(a.id)).toEqual([
        done,
        fixCheck("T2", "d"),
        fixCheck("T1", "e"),
      ]);
    });

    it("fails the fix checks still checking, and only those", async () => {
      await store.saveAnalysis(a);
      const done = fixCheck("T1", "d", { state: "done", verdict: "addressed", reason: "Fixed" });
      await store.saveFixCheck(a.id, done);
      await store.saveFixCheck(a.id, fixCheck("T2", "d"));
      expect(await store.failCheckingFixChecks("2026-10-21T11:00:00Z", "Stopped")).toBe(1);
      expect(await store.getFixChecks(a.id, "d".repeat(40))).toEqual([
        done,
        fixCheck("T2", "d", { state: "failed", error: "Stopped", endedAt: "2026-10-21T11:00:00Z" }),
      ]);
    });

    it("records posted comments, apart for each publication", async () => {
      await store.saveAnalysis(a);
      await store.recordPostedComment(a.id, 1, summaryKey, "101");
      await store.recordPostedComment(a.id, 1, d3Key, "102");
      await store.recordPostedComment(a.id, 2, summaryKey, "201");

      expect(Object.fromEntries(await store.getPostedComments(a.id, 1))).toEqual({
        summary: "101",
        "decision:d3": "102",
      });
      expect(Object.fromEntries(await store.getPostedComments(a.id, 2))).toEqual({
        summary: "201",
      });
    });

    it("records publications, by number", async () => {
      await store.saveAnalysis(a);
      const second: StoredPublication = {
        number: 2,
        id: null,
        receipt: { ...receipt, publishedAt: "2026-10-21T11:00:00Z" },
      };
      await store.recordPublication(a.id, second);
      await store.recordPublication(a.id, first);
      expect(await store.getPublications(a.id)).toEqual([first, second]);
    });

    it("counts each of a PR's reviews and their comments as activity", async () => {
      await store.saveAnalysis(a);
      await store.recordPostedComment(a.id, 1, d3Key, "102");
      await store.recordPublication(a.id, first);
      await store.recordPostedComment(a.id, 2, d3Key, "202");
      await store.recordPublication(a.id, {
        number: 2,
        id: null,
        receipt: { ...receipt, publishedAt: "2026-10-21T11:00:00Z" },
      });

      const activity = await store.getReviewActivity("2026-10-21T00:00:00Z");
      expect(activity.reviews.map((one) => one.at)).toEqual([
        receipt.publishedAt,
        "2026-10-21T11:00:00Z",
      ]);
      expect(activity.comments).toHaveLength(2);
    });

    it("keeps each analysis's data apart", async () => {
      await store.saveAnalysis(a);
      await store.saveAnalysis(b);
      await store.savePointReview(a.id, review("d1", "raised"));
      await store.recordPostedComment(a.id, 1, summaryKey, "101");
      await store.recordPublication(a.id, first);

      expect(await store.getPointReviews(b.id)).toEqual([]);
      expect([...(await store.getPostedComments(b.id, 1))]).toEqual([]);
      expect(await store.getPublications(b.id)).toEqual([]);
    });

    it("keeps the model option last used, the latest replacing the one before", async () => {
      expect(await store.getLastModelOption()).toBeNull();
      await store.recordModelOption("claude-code/claude-opus-5-5");
      await store.recordModelOption("codex/gpt-6-sol");

      expect(await store.getLastModelOption()).toBe("codex/gpt-6-sol");
    });

    it("keeps its own copies of what it stores and returns", async () => {
      const warnings: string[] = [];
      await store.saveAnalysis({ ...a, warnings });
      warnings.push("changed after saving");

      const first = await store.getAnalysis(a.id);
      if (first !== null) Reflect.set(first, "status", "failed");

      expect(await store.getAnalysis(a.id)).toEqual(a);
    });
  });
};
