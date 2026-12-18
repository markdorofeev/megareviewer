import { describe, expect, it } from "vitest";
import { type Analysis, analysisId } from "../../domain/review/index.ts";
import {
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
} from "../events/index.ts";
import {
  FakeCheckoutDiffs,
  FakeCodeParser,
  FakeCodeSearch,
  FakeLineHistory,
  FakeLocalCheckout,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakePullRequestHistory,
  FakeRepositoryCopies,
  FakeTicketSource,
  FixedClock,
  InMemoryAnalysisStore,
  InMemoryFeatureFlagStore,
  InMemoryFileCache,
  InMemoryHarnessStore,
  InMemoryKnownCheckouts,
  InMemoryLineHistoryStore,
  InMemoryPreferenceStore,
  InMemoryTranscriptStore,
  RecordingLogger,
  smallFeature,
  smallFeatureAnalysis,
  smallFeatureLastReview,
  smallFeaturePushed,
  smallFeaturePushedFiles,
  smallFeatureSince,
} from "../testing/index.ts";
import { createUseCases } from "./create-use-cases.ts";

const { ref } = smallFeature.pullRequest;
const before = smallFeature.pullRequest.headSha;

/** small-feature after the push, analyzed. */
const pushedKey = { ...smallFeatureAnalysis.key, headSha: smallFeaturePushed.headSha };
const pushed: Analysis = {
  ...smallFeatureAnalysis,
  id: analysisId(pushedKey),
  key: pushedKey,
  pullRequest: smallFeatureAnalysis.pullRequest && {
    ...smallFeatureAnalysis.pullRequest,
    ...smallFeaturePushed,
  },
  files: smallFeaturePushedFiles,
};

const setup = async (
  options: {
    /** Whether small-feature's analysis before the push is kept, published from. */
    readonly publishedHere?: boolean;
    readonly checkouts?: FakeLocalCheckouts;
    readonly analysis?: Analysis;
  } = {},
) => {
  const history = new FakePullRequestHistory({ host: "github" });
  history.setLastReview(ref, null);
  const checkoutDiffs = new FakeCheckoutDiffs();
  const store = new InMemoryAnalysisStore();
  const logger = new RecordingLogger();
  const useCases = createUseCases(
    {
      hosts: {},
      threads: {},
      statuses: {},
      pullRequestHistory: { github: history },
      checkoutDiffs,
      tickets: new FakeTicketSource(),
      models: new FakeModelCatalog(),
      store,
      fileCache: new InMemoryFileCache(),
      lineHistory: new FakeLineHistory(),
      lineHistoryStore: new InMemoryLineHistoryStore(),
      featureFlags: new InMemoryFeatureFlagStore(),
      transcripts: new InMemoryTranscriptStore(),
      preferences: new InMemoryPreferenceStore(),
      history: {},
      checkouts: options.checkouts ?? new FakeLocalCheckouts(),
      harnessSource: () => null,
      harnessStore: new InMemoryHarnessStore(),
      knownCheckouts: new InMemoryKnownCheckouts(),
      copies: new FakeRepositoryCopies(),
      parser: new FakeCodeParser(),
      codeSearch: new FakeCodeSearch(),
      events: createAnalysisEvents(),
      clarificationEvents: createClarificationEvents(),
      fixCheckEvents: createFixCheckEvents(),
      clock: new FixedClock("2026-10-21T10:00:00Z"),
      logger,
    },
    { version: "1.2.3" },
  );
  const analysis = options.analysis ?? pushed;
  await store.saveAnalysis(analysis);
  if (options.publishedHere ?? true) {
    await store.saveAnalysis(smallFeatureAnalysis);
    await store.recordPublication(smallFeatureAnalysis.id, {
      number: 1,
      id: null,
      receipt: { url: null, publishedAt: smallFeatureLastReview.at, postedCommentIds: {} },
    });
  }
  return { useCases, history, checkoutDiffs, logger, id: analysis.id };
};

const hostReview = { headSha: before, at: "2026-10-21T09:45:00.000Z", source: "host" } as const;

describe("sinceLastReview", () => {
  it("reads the delta since a review published here, from the analysis kept of its head", async () => {
    const { useCases, history, id } = await setup();
    expect(await useCases.sinceLastReview(id)).toEqual({
      ok: true,
      value: { delta: smallFeatureSince },
    });
    expect(history.asked).toEqual(["lastReview"]);
  });

  it("has none without a last review, or on the last review's own head", async () => {
    const without = await setup({ publishedHere: false });
    expect(await without.useCases.sinceLastReview(without.id)).toEqual({
      ok: true,
      value: { delta: null },
    });
    const same = await setup({ analysis: smallFeatureAnalysis });
    expect(await same.useCases.sinceLastReview(same.id)).toEqual({
      ok: true,
      value: { delta: null },
    });
  });

  it("reads a review submitted on the host, and its diff from the host", async () => {
    const { useCases, history, id } = await setup({ publishedHere: false });
    history.setLastReview(ref, hostReview);
    history.setDiff(ref, before, smallFeature.pullRequest.diff);
    const result = await useCases.sinceLastReview(id);
    expect(result.ok && result.value.delta).toEqual({
      ...smallFeatureSince,
      lastReview: hostReview,
    });
    expect(history.asked).toEqual([
      "lastReview",
      `diffAt ${smallFeature.pullRequest.baseSha}...${before}`,
    ]);
  });

  it("takes the newer of the two", async () => {
    const { useCases, history, id } = await setup();
    history.setLastReview(ref, { ...hostReview, headSha: smallFeaturePushed.headSha });
    expect(await useCases.sinceLastReview(id)).toEqual({ ok: true, value: { delta: null } });
  });

  it("reads the diff from a repository on this machine when the host no longer has the commit", async () => {
    const checkout = new FakeLocalCheckout({ [before]: {} });
    const checkouts = new FakeLocalCheckouts({ checkout, dir: "/src/shop", namesRepo: true });
    const { useCases, history, checkoutDiffs, id } = await setup({
      publishedHere: false,
      checkouts,
    });
    history.setLastReview(ref, hostReview);
    checkoutDiffs.setDiff("/src/shop", before, smallFeature.pullRequest.diff);
    const result = await useCases.sinceLastReview(id);
    expect(result.ok && result.value.delta?.hunks).toEqual(smallFeatureSince.hunks);
    expect(checkoutDiffs.asked).toEqual([
      `/src/shop ${smallFeature.pullRequest.baseSha}...${before}`,
    ]);
  });

  it("has none, and logs why, when nothing has the diff", async () => {
    const { useCases, history, logger, id } = await setup({ publishedHere: false });
    history.setLastReview(ref, hostReview);
    expect(await useCases.sinceLastReview(id)).toEqual({ ok: true, value: { delta: null } });
    expect(logger.entries.map((entry) => entry.message)).toContain(
      "No Since your review: the diff at the last review can't be read",
    );
  });

  it("has none when the host fails to give a diff it has, rather than a failed page", async () => {
    const { useCases, history, logger, id } = await setup({ publishedHere: false });
    history.setLastReview(ref, hostReview);
    history.setDiff(ref, before, smallFeature.pullRequest.diff);
    history.failNext({ kind: "rate-limited", message: "later", retryAfterSeconds: 60 }, "diffAt");
    expect(await useCases.sinceLastReview(id)).toEqual({ ok: true, value: { delta: null } });
    expect(logger.entries.at(-1)?.fields).toMatchObject({
      reason: "The host didn't give the diff: later",
    });
  });

  it("still reads a review published here when the host can't be read", async () => {
    const { useCases, history, logger, id } = await setup();
    history.failNext({ kind: "network", message: "down", retryAfterSeconds: null });
    expect(await useCases.sinceLastReview(id)).toEqual({
      ok: true,
      value: { delta: smallFeatureSince },
    });
    expect(logger.entries.map((entry) => entry.message)).toContain(
      "Couldn't read the last review from the host",
    );
  });

  it("keeps the delta by analysis and last review, and reads again once the review moves", async () => {
    const { useCases, history, id } = await setup({ publishedHere: false });
    history.setLastReview(ref, hostReview);
    history.setDiff(ref, before, smallFeature.pullRequest.diff);
    await useCases.sinceLastReview(id);
    await useCases.sinceLastReview(id);
    expect(history.asked.filter((one) => one.startsWith("diffAt"))).toHaveLength(1);
    history.setLastReview(ref, { ...hostReview, at: "2026-10-21T09:50:00.000Z" });
    await useCases.sinceLastReview(id);
    expect(history.asked.filter((one) => one.startsWith("diffAt"))).toHaveLength(2);
  });

  it("has none after a rebase that changed nothing of the PR", async () => {
    const rebasedKey = { ...smallFeatureAnalysis.key, headSha: "6".repeat(40) };
    const rebased = { ...smallFeatureAnalysis, id: analysisId(rebasedKey), key: rebasedKey };
    const { useCases, id } = await setup({ analysis: rebased });
    expect(await useCases.sinceLastReview(id)).toEqual({ ok: true, value: { delta: null } });
  });

  it("has none while the analysis is still collecting, and fails for one it doesn't have", async () => {
    const collecting = {
      ...pushed,
      stages: { ...pushed.stages, collect: "running" as const },
      files: [],
    };
    const { useCases, id } = await setup({ analysis: collecting });
    expect(await useCases.sinceLastReview(id)).toEqual({ ok: true, value: { delta: null } });
    const missing = await useCases.sinceLastReview(
      analysisId({ ...pushedKey, headSha: "7".repeat(40) }),
    );
    expect(!missing.ok && missing.error.code).toBe("not-found");
  });
});
