import { describe, expect, it } from "vitest";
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
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakePullRequestStatusSource,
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
  smallFeatureStatus,
} from "../testing/index.ts";
import { createUseCases } from "./create-use-cases.ts";

const setup = async (options: { configured?: boolean } = {}) => {
  const statuses = new FakePullRequestStatusSource({ host: "github" });
  statuses.setStatus(smallFeature.pullRequest.ref, smallFeatureStatus);
  const store = new InMemoryAnalysisStore();
  const useCases = createUseCases(
    {
      hosts: {},
      threads: {},
      statuses: options.configured === false ? {} : { github: statuses },
      pullRequestHistory: {},
      checkoutDiffs: new FakeCheckoutDiffs(),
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
      checkouts: new FakeLocalCheckouts(),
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
      logger: new RecordingLogger(),
    },
    { version: "1.2.3" },
  );
  await store.saveAnalysis(smallFeatureAnalysis);
  return { statuses, useCases, id: smallFeatureAnalysis.id };
};

describe("getPullRequestStatus", () => {
  it("reads the status from the PR's host, with the checks on the analysis's head", async () => {
    const { statuses, useCases, id } = await setup();
    expect(await useCases.getPullRequestStatus(id)).toEqual({
      ok: true,
      value: smallFeatureStatus,
    });
    expect(statuses.asked).toEqual([smallFeatureAnalysis.key.headSha]);
  });

  it("fails as a host error, leaving the analysis readable", async () => {
    const { statuses, useCases, id } = await setup();
    statuses.failNext({ kind: "network", message: "down", retryAfterSeconds: null });
    expect(await useCases.getPullRequestStatus(id)).toEqual({
      ok: false,
      error: { code: "host-error", message: "down" },
    });
    expect((await useCases.getAnalysisView(id)).ok).toBe(true);
  });

  it("needs a known analysis and a configured host", async () => {
    const unconfigured = await setup({ configured: false });
    expect(await unconfigured.useCases.getPullRequestStatus(unconfigured.id)).toMatchObject({
      ok: false,
      error: { code: "host-not-configured" },
    });
    const { useCases } = await setup();
    expect(
      await useCases.getPullRequestStatus("a_0000000000000000" as typeof smallFeatureAnalysis.id),
    ).toMatchObject({ ok: false, error: { code: "not-found" } });
  });
});
