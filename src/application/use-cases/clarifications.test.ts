import { describe, expect, it } from "vitest";
import {
  type Analysis,
  type Clarification,
  type ClarificationId,
  PointId,
} from "../../domain/review/index.ts";
import { err } from "../../domain/shared/index.ts";
import {
  type ClarificationEvent,
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
} from "../events/index.ts";
import type { KeptInput } from "../ports/index.ts";
import {
  allFixtures,
  FakeCheckoutDiffs,
  FakeClarifier,
  FakeCodeParser,
  FakeCodeSearch,
  FakeGitHost,
  FakeLineHistory,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakeRepositoryCopies,
  FakeTicketSource,
  FixedClock,
  fakeModelOption,
  InMemoryAnalysisStore,
  InMemoryFeatureFlagStore,
  InMemoryFileCache,
  InMemoryHarnessStore,
  InMemoryKnownCheckouts,
  InMemoryLineHistoryStore,
  InMemoryPreferenceStore,
  InMemoryTranscriptStore,
  RecordingLogger,
  smallFeatureAnalysis,
  smallFeatureInput,
} from "../testing/index.ts";
import { INTERRUPTED, REBUILT_INPUT } from "./clarifications.ts";
import { createUseCases } from "./index.ts";

const { id } = smallFeatureAnalysis;
const f1 = PointId.parse("f1");
const m1 = PointId.parse("m1");
const kept: KeptInput = { input: smallFeatureInput, tour: true, reads: false, search: false };

/** The run's option, which the analysis records: Haiku 5.5 on the API. */
const runOption = fakeModelOption({
  provider: "anthropic-api",
  providerName: "Anthropic API",
  model: "claude-haiku-5-5",
  modelName: "Haiku 5.5",
});

const setup = async (
  options: {
    readonly analysis?: Analysis;
    readonly available?: boolean;
    readonly clarifier?: FakeClarifier;
    /** The provider can't make the call. */
    readonly noClarifier?: boolean;
    readonly keep?: boolean;
    readonly kept?: KeptInput;
  } = {},
) => {
  const clock = new FixedClock("2026-12-03T10:00:00Z");
  const store = new InMemoryAnalysisStore();
  const transcripts = new InMemoryTranscriptStore(clock);
  const clarifier = options.clarifier ?? new FakeClarifier({ transcripts: true });
  const clarificationEvents = createClarificationEvents();
  const logger = new RecordingLogger();
  const useCases = createUseCases(
    {
      hosts: { github: new FakeGitHost({ host: "github", fixtures: allFixtures, clock }) },
      tickets: new FakeTicketSource(),
      models: new FakeModelCatalog({
        clarifier: options.noClarifier === true ? null : clarifier,
        options: [
          options.available === false
            ? { ...runOption, available: false, reason: "Not signed in" }
            : runOption,
        ],
      }),
      store,
      fileCache: new InMemoryFileCache(),
      lineHistory: new FakeLineHistory(),
      lineHistoryStore: new InMemoryLineHistoryStore(),
      featureFlags: new InMemoryFeatureFlagStore(),
      transcripts,
      preferences: new InMemoryPreferenceStore(),
      history: {},
      checkouts: new FakeLocalCheckouts(),
      harnessSource: () => null,
      harnessStore: new InMemoryHarnessStore(),
      knownCheckouts: new InMemoryKnownCheckouts(),
      copies: new FakeRepositoryCopies(),
      threads: {},
      statuses: {},
      pullRequestHistory: {},
      checkoutDiffs: new FakeCheckoutDiffs(),
      parser: new FakeCodeParser(),
      codeSearch: new FakeCodeSearch(),
      events: createAnalysisEvents(),
      clarificationEvents,
      fixCheckEvents: createFixCheckEvents(),
      clock,
      logger,
    },
    { version: "1.2.3" },
  );
  await store.saveAnalysis(options.analysis ?? smallFeatureAnalysis);
  if (options.keep !== false) await transcripts.saveInput(id, options.kept ?? kept);

  /** The clarification's events until it ends, and it as it ended. */
  const ended = (clarificationId: ClarificationId) =>
    new Promise<{ events: ClarificationEvent[]; clarification: Clarification }>((resolve) => {
      const seen: ClarificationEvent[] = [];
      const leave = clarificationEvents.subscribe(clarificationId, (event) => {
        seen.push(event);
        if (event.type !== "ended") return;
        leave();
        resolve({ events: seen, clarification: event.clarification });
      });
    });

  /** Asks, and resolves with what came of it. */
  const ask = async (pointId: PointId, question: string) => {
    const asked = await useCases.askAboutPoint(id, pointId, question);
    if (!asked.ok) throw new Error(asked.error.message);
    return { asked: asked.value, ...(await ended(asked.value.id)) };
  };

  return {
    clock,
    store,
    transcripts,
    clarifier,
    clarificationEvents,
    logger,
    useCases,
    ask,
    ended,
  };
};

describe("askAboutPoint", () => {
  it("answers a question about a finding, streaming the answer, and keeps its call", async () => {
    const { ask, clarifier, store, useCases } = await setup();
    const question = "Isn't the cache cleared when an order changes?";
    const { asked, events, clarification } = await ask(f1, question);

    expect(asked).toMatchObject({ pointId: f1, order: 1, question, state: "answering" });
    const answer = `Answer to: ${question}`;
    expect(events.map((event) => (event.type === "text" ? event.text : "ended"))).toEqual([
      answer.slice(0, Math.ceil(answer.length / 3)),
      answer.slice(0, 2 * Math.ceil(answer.length / 3)),
      answer,
      "ended",
    ]);
    expect(clarification).toMatchObject({
      state: "answered",
      answer,
      error: null,
      endedAt: "2026-12-03T10:00:00.000Z",
      usage: { pass: "clarification", cacheReadTokens: 5_815 },
      call: {
        pass: "clarification",
        attempt: 1,
        outcome: "ok",
        problems: [],
        transcript: "clarification-1-1796292000000",
      },
    });
    expect(await store.getClarifications(id)).toEqual([clarification]);
    const transcript = await useCases.getTranscript(id, "clarification-1-1796292000000");
    expect(transcript.ok && transcript.value).toContain(question);

    expect(clarifier.calls).toEqual([
      {
        input: smallFeatureInput,
        run: { tour: true, reads: false, search: false },
        point: {
          kind: "finding",
          title: "Serves a stale receipt for an hour after its order changes",
          explanation: expect.stringContaining("keyed by order ID alone"),
          type: "logic",
          severity: "major",
          path: "src/services/receipts.ts",
          side: "new",
          startLine: 9,
          line: 11,
          suggestion: null,
          mismatch: null,
        },
        earlier: [],
        question,
      },
    ]);
  });

  it("carries a point's earlier answers in a follow-up, and never another point's", async () => {
    const { ask, clarifier } = await setup();
    await ask(f1, "Why an hour?");
    await ask(m1, "Was the rate limit asked for?");
    const { asked } = await ask(f1, "And the smallest fix?");

    expect(asked.order).toBe(2);
    expect(clarifier.calls.map((call) => call.earlier)).toEqual([
      [],
      [],
      [{ question: "Why an hour?", answer: "Answer to: Why an hour?" }],
    ]);
  });

  it("asks about a mismatch no finding names, with its kind, words and files", async () => {
    const { ask, clarifier } = await setup();
    await ask(PointId.parse("m2"), "Where would the setting be read?");
    expect(clarifier.calls[0]?.point).toEqual({
      kind: "mismatch",
      mismatchKind: "missing",
      description: expect.stringContaining("cache lifetime should be configurable"),
      paths: ["config/app.yaml", "src/services/receipts.ts"],
    });
  });

  it("answers one question at a time on a point, and others on other points", async () => {
    const { useCases, clarifier, ended } = await setup();
    const release = clarifier.hold();
    const first = await useCases.askAboutPoint(id, f1, "First?");
    expect(await useCases.askAboutPoint(id, f1, "Second?")).toEqual(
      err({ code: "conflict", message: "Claude is still answering a question about this point" }),
    );
    const other = await useCases.askAboutPoint(id, m1, "Other?");
    expect(other.ok).toBe(true);
    if (!first.ok) throw new Error("not asked");
    const done = ended(first.value.id);
    release();
    await done;
    expect((await useCases.askAboutPoint(id, f1, "Second?")).ok).toBe(true);
  });

  it("refuses a point the run doesn't have, a run that isn't there, and an option that can't run", async () => {
    const { useCases } = await setup();
    expect(await useCases.askAboutPoint(id, PointId.parse("f9"), "?")).toEqual(
      err({ code: "not-found", message: `No point f9 in analysis ${id}` }),
    );
    const running = await setup({
      analysis: {
        ...smallFeatureAnalysis,
        stages: { ...smallFeatureAnalysis.stages, findings: "running" },
      },
    });
    expect(await running.useCases.askAboutPoint(id, f1, "?")).toEqual(
      err({ code: "analysis-not-complete", message: "The review hasn't landed yet" }),
    );
    const noRun = await setup({ analysis: { ...smallFeatureAnalysis, modelOption: null } });
    expect((await noRun.useCases.askAboutPoint(id, f1, "?")).ok).toBe(false);
    const signedOut = await setup({ available: false });
    expect(await signedOut.useCases.askAboutPoint(id, f1, "?")).toEqual(
      err({
        code: "model-unavailable",
        message: "Haiku 5.5 through Anthropic API can't run: Not signed in",
      }),
    );
    const noClarifier = await setup({ noClarifier: true });
    expect(await noClarifier.useCases.askAboutPoint(id, f1, "?")).toEqual(
      err({
        code: "model-unavailable",
        message: "Haiku 5.5 through Anthropic API can't answer questions",
      }),
    );
  });

  it("says why an answer failed, on the clarification and its call", async () => {
    const clarifier = new FakeClarifier();
    clarifier.script(err({ kind: "overloaded", message: "Overloaded" }));
    const { ask } = await setup({ clarifier });
    const { events, clarification } = await ask(f1, "Why?");
    expect(events.map((event) => event.type)).toEqual(["ended"]);
    expect(clarification).toMatchObject({
      state: "failed",
      answer: null,
      error: "Overloaded",
      usage: null,
      call: { outcome: "failed", error: { kind: "overloaded", message: "Overloaded" } },
    });
  });

  it("answers from an input read again when the run's wasn't kept, and says so", async () => {
    const { ask, clarifier } = await setup({ keep: false });
    const { clarification } = await ask(f1, "Why?");
    expect(clarification.state).toBe("answered");
    expect(clarification.call?.problems).toEqual([REBUILT_INPUT]);
    expect(clarifier.calls[0]?.run).toEqual({ tour: false, reads: false, search: false });
    expect(clarifier.calls[0]?.input.pullRequest.title).toBe(smallFeatureInput.pullRequest.title);
  });

  it("sends the union with the search variant when the run could search, and never searches", async () => {
    const { ask, clarifier } = await setup({ kept: { ...kept, search: true } });
    await ask(f1, "Why?");
    expect(clarifier.calls[0]?.run).toEqual({ tour: true, reads: false, search: true });
    const rebuilt = await setup({
      keep: false,
      analysis: { ...smallFeatureAnalysis, codeSearch: { status: "on", repositories: 3 } },
    });
    await rebuilt.ask(f1, "Why?");
    expect(rebuilt.clarifier.calls[0]?.run.search).toBe(true);
    const off = await setup({
      keep: false,
      analysis: {
        ...smallFeatureAnalysis,
        codeSearch: { status: "not-installed", repositories: 0 },
      },
    });
    await off.ask(f1, "Why?");
    expect(off.clarifier.calls[0]?.run.search).toBe(false);
  });

  it("drops an answer whose run was removed while it was written", async () => {
    const { useCases, clarifier, store, ended } = await setup();
    const release = clarifier.hold();
    const asked = await useCases.askAboutPoint(id, f1, "Why?");
    if (!asked.ok) throw new Error("not asked");
    await store.clearClarifications(id);
    const done = ended(asked.value.id);
    release();
    await done;
    expect(await store.getClarifications(id)).toEqual([]);
  });

  it("removes the conversations with the run, and with a new run", async () => {
    const { ask, useCases, store } = await setup();
    await ask(f1, "Why?");
    expect(await useCases.removeModelRun(id)).toMatchObject({ ok: true });
    expect(await store.getClarifications(id)).toEqual([]);

    const again = await setup({ analysis: { ...smallFeatureAnalysis, modelError: null } });
    await again.ask(f1, "Why?");
    // A run that failed in its findings leaves its intent's points to ask about.
    await again.store.saveAnalysis({
      ...smallFeatureAnalysis,
      stages: { ...smallFeatureAnalysis.stages, findings: "failed" },
    });
    expect((await again.useCases.runModel(id, runOption.id)).ok).toBe(true);
    expect(await again.store.getClarifications(id)).toEqual([]);
  });

  it("fails at startup the questions an earlier exit left answering", async () => {
    const { useCases, clarifier, store } = await setup();
    clarifier.hold();
    await useCases.askAboutPoint(id, f1, "Why?");
    expect(await useCases.failInterruptedClarifications()).toBe(1);
    expect(await store.getClarifications(id)).toEqual([
      expect.objectContaining({ state: "failed", error: INTERRUPTED }),
    ]);
  });

  it("gives a clarification by its ID, and not-found for another", async () => {
    const { ask, useCases } = await setup();
    const { clarification } = await ask(f1, "Why?");
    expect(await useCases.getClarification(id, clarification.id)).toEqual({
      ok: true,
      value: clarification,
    });
    const other = { ...clarification, id: "c_0000000000000000" as ClarificationId };
    expect((await useCases.getClarification(id, other.id)).ok).toBe(false);
  });
});
