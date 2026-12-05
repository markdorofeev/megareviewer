import { describe, expect, it } from "vitest";
import { type FileChange, HunkId } from "../../domain/diff/index.ts";
import { type PastChange, TicketKey } from "../../domain/history/index.ts";
import type { Analysis, Ticket } from "../../domain/review/index.ts";
import type { LineHistoryStore } from "../ports/index.ts";
import {
  FakeAnalysisModel,
  type FakeClone,
  FakeLineHistory,
  FakeLocalCheckout,
  FakeLocalCheckouts,
  FakeRepositoryCopies,
  FakeTicketSource,
  FixedClock,
  InMemoryKnownCheckouts,
  InMemoryLineHistoryStore,
  JIRA_REFUSAL,
  RecordingLogger,
  smallFeatureAnalysis,
  smallFeatureInput,
} from "../testing/index.ts";
import { HISTORY_GIT_MS, oldRanges, readLineHistory } from "./line-history.ts";
import { fitToModel } from "./model-input.ts";

const sha = (digit: string) => digit.repeat(40);
const BASE = smallFeatureAnalysis.pullRequest?.baseSha ?? "";
const repo = smallFeatureAnalysis.key.ref.repo;
const DIR = "/code/shop";
/** config/app.yaml's hunk that removes its line 13. */
const HUNK = HunkId.parse("h_fbaf18305007c20a");

const ticket = (key: string, summary: string, type: string): Ticket => ({
  key,
  url: `https://example.atlassian.net/browse/${key}`,
  summary,
  description: "",
  type,
  status: "Done",
});

const fix = {
  commit: sha("a"),
  mergedAt: "2025-03-14T09:00:00.000Z",
  pullRequest: 812,
  subject: "PAY-41: Skip the charge when the key was seen",
  ticketKeys: [TicketKey.parse("PAY-41")],
};
const older = {
  commit: sha("b"),
  mergedAt: "2024-11-02T09:00:00.000Z",
  pullRequest: null,
  subject: "Add the config",
  ticketKeys: [TicketKey.parse("PAY-9")],
};

const clone = (fields: Partial<FakeClone> = {}): FakeClone => ({
  commits: [BASE],
  lines: { "config/app.yaml": { 13: [sha("a"), sha("b")] } },
  changes: [fix, older],
  ...fields,
});

/** A copy of config/app.yaml's file at another path, its hunk under another ID. */
const fileAt = (path: string, index: number): FileChange => {
  const file = smallFeatureAnalysis.files[0];
  if (file === undefined) throw new Error("small-feature has files");
  return {
    ...file,
    path,
    hunks: file.hunks.map((hunk, at) => ({
      ...hunk,
      id: HunkId.parse(`h_${(index * 16 + at).toString(16).padStart(16, "0")}`),
      path,
    })),
  };
};

const setup = (
  options: {
    clones?: Readonly<Record<string, FakeClone>>;
    pointed?: string | null;
    namesRepo?: boolean;
    store?: LineHistoryStore;
    tickets?: FakeTicketSource;
    copies?: FakeRepositoryCopies;
  } = {},
) => {
  const clock = new FixedClock("2026-12-05T10:00:00.000Z");
  const lineHistory = new FakeLineHistory(options.clones ?? { [DIR]: clone() });
  const lineHistoryStore = options.store ?? new InMemoryLineHistoryStore();
  const tickets =
    options.tickets ??
    new FakeTicketSource({
      tickets: [ticket("PAY-41", "Customers charged twice on retry", "Bug")],
      clock,
    });
  const pointed = options.pointed === undefined ? DIR : options.pointed;
  const checkouts = new FakeLocalCheckouts(
    pointed === null
      ? null
      : {
          dir: pointed,
          namesRepo: options.namesRepo ?? true,
          checkout: new FakeLocalCheckout({}),
        },
    { searchFolder: null },
  );
  const logger = new RecordingLogger();
  const deps = {
    lineHistory,
    lineHistoryStore,
    tickets,
    checkouts,
    knownCheckouts: new InMemoryKnownCheckouts(),
    copies: options.copies ?? new FakeRepositoryCopies(),
    clock,
    logger,
  };
  const read = (analysis: Analysis = smallFeatureAnalysis) => readLineHistory(deps, analysis);
  const load = () => lineHistoryStore.load(smallFeatureAnalysis.id, tickets.site);
  const logged = (message: string) =>
    logger.entries.filter((entry) => entry.message === message).map((entry) => entry.fields);
  return { clock, lineHistory, lineHistoryStore, tickets, logger, read, load, logged };
};

describe("oldRanges", () => {
  it("is each hunk's removed lines by the file's old path, without added files or proved hunks", () => {
    expect(oldRanges(smallFeatureAnalysis.files, [])).toEqual([
      { oldPath: "config/app.yaml", hunks: [{ hunkId: HUNK, ranges: [{ first: 13, last: 13 }] }] },
    ]);
    const renamed = { ...fileAt("config/new.yaml", 1), oldPath: "config/app.yaml" };
    expect(oldRanges([renamed], [])[0]?.oldPath).toBe("config/app.yaml");
    const proof = {
      kind: "whitespace",
      hunkId: HUNK,
      path: "config/app.yaml",
      detail: "",
    } as const;
    expect(oldRanges(smallFeatureAnalysis.files, [proof])).toEqual([]);
    expect(oldRanges(smallFeatureAnalysis.files, [{ ...proof, hunkId: null }])).toEqual([]);
  });
});

describe("readLineHistory", () => {
  it("keeps who wrote each removed line, the hunk's changes, the past changes and their tickets", async () => {
    const { read, load, logged, lineHistory } = setup();
    await read();
    const history = await load();
    expect(history?.read).toEqual({
      state: "read",
      checkout: { folder: DIR, baseCommit: BASE },
      gitMs: 0,
      gitProcesses: 4,
      jiraMs: 0,
      jiraRequests: 1,
    });
    expect(history?.origins).toEqual([
      { hunkId: HUNK, range: { first: 13, last: 13 }, commit: sha("a") },
    ]);
    expect(history?.changes).toEqual([
      { hunkId: HUNK, position: 0, commit: sha("a") },
      { hunkId: HUNK, position: 1, commit: sha("b") },
    ]);
    expect(history?.pastChanges.get(sha("a"))).toEqual({ ...fix, repository: repo });
    expect(history?.tickets.get(TicketKey.parse("PAY-41"))).toMatchObject({
      found: true,
      type: "Bug",
    });
    expect(lineHistory.reads.map((call) => call.method)).toEqual([
      "origins",
      "changes",
      "describe",
    ]);
    expect(logged("Read the line history of an analysis")).toEqual([
      {
        analysisId: smallFeatureAnalysis.id,
        state: "read",
        hunks: 1,
        pastChanges: 2,
        pastChangesKnown: 0,
        tickets: 2,
        ticketsFromJira: 1,
        ticketsStale: 0,
        fixes: 1,
        gitMs: 0,
        gitProcesses: 4,
        jiraMs: 0,
        jiraRequests: 1,
      },
    ]);
    expect(logged("Jira couldn't fetch a ticket for line history")).toEqual([
      { analysisId: smallFeatureAnalysis.id, key: "PAY-9", message: JIRA_REFUSAL },
    ]);
  });

  it("describes only the commits it doesn't know, and asks Jira only for missing or stale tickets", async () => {
    const store = new InMemoryLineHistoryStore();
    const known: PastChange = { ...fix, repository: repo };
    await store.savePastChanges([known]);
    const site = "https://example.atlassian.net";
    await store.saveTicketSummaries(site, [
      {
        found: true,
        key: TicketKey.parse("PAY-41"),
        summary: "Customers charged twice on retry",
        type: "Bug",
        fetchedAt: "2026-12-01T10:00:00.000Z",
      },
      {
        found: false,
        key: TicketKey.parse("PAY-9"),
        refusal: JIRA_REFUSAL,
        fetchedAt: "2026-12-05T01:00:00.000Z",
      },
    ]);
    const { read, lineHistory, tickets, logged } = setup({ store });
    await read();
    expect(lineHistory.reads.find((call) => call.method === "describe")?.commits).toEqual([
      sha("b"),
    ]);
    expect(tickets.summaryCalls).toEqual([]);
    expect(logged("Read the line history of an analysis")[0]).toMatchObject({
      pastChangesKnown: 1,
      jiraRequests: 0,
    });

    // A week on, the summary is stale, and a day on, so is the refusal.
    const later = setup({ store });
    later.clock.advance(7 * 24 * 60 * 60 * 1000);
    await later.read();
    expect(later.tickets.summaryCalls).toEqual([["PAY-41", "PAY-9"]]);
    expect(later.logged("Read the line history of an analysis")[0]).toMatchObject({
      ticketsStale: 2,
      jiraRequests: 1,
    });
  });

  it("says why there's none: no clone, a shallow one, one without the base commit, or no git", async () => {
    const gapOf = async (options: Parameters<typeof setup>[0]) => {
      const run = setup(options);
      await run.read();
      expect(run.lineHistory.reads).toEqual([]);
      const gap = run.logged("Found no line history for an analysis")[0]?.gap;
      expect((await run.load())?.read).toMatchObject({ state: "none", gap });
      return gap;
    };
    expect(await gapOf({ pointed: null })).toBe("no-clone");
    expect(await gapOf({ clones: { [DIR]: clone({ shallow: true }) } })).toBe("shallow-clone");
    expect(await gapOf({ clones: { [DIR]: clone({ commits: [] }) } })).toBe("no-base-commit");
    expect(await gapOf({ clones: { [DIR]: clone({ commits: [] }) }, namesRepo: false })).toBe(
      "no-clone",
    );
    expect(await gapOf({ clones: { [DIR]: clone({ noGit: true }) } })).toBe("git-missing");
    expect(await gapOf({ clones: {} })).toBe("git-failed");
  });

  it("never reads megareviewer's own copy", async () => {
    const copies = new FakeRepositoryCopies({ downloadFolder: "/home/lee/.megareviewer/repos" });
    const run = setup({
      pointed: "/home/lee/.megareviewer/repos/github/acme/shop",
      clones: { "/home/lee/.megareviewer/repos/github/acme/shop": clone() },
      copies,
    });
    await run.read();
    expect(run.lineHistory.calls).toEqual([]);
    expect((await run.load())?.read).toEqual({ state: "none", gap: "no-clone", folder: null });
  });

  it("runs 8 files at a time, stops git at 30 s, and keeps what it read by then", async () => {
    const paths = Array.from({ length: 10 }, (_, at) => `config/app-${at}.yaml`);
    const lines = Object.fromEntries(paths.map((path) => [path, { 13: [sha("a")] }]));
    const run = setup({ clones: { [DIR]: clone({ lines, slow: paths.slice(1) }) } });
    const analysis = { ...smallFeatureAnalysis, files: paths.map(fileAt) };
    const reading = run.read(analysis);
    await new Promise((resolve) => setImmediate(resolve));
    // The first file is read; the next 8 run until stopped, and the last waits for one of them.
    expect(run.lineHistory.reads.filter((call) => call.method === "origins")).toHaveLength(9);
    run.clock.advance(HISTORY_GIT_MS);
    await reading;
    const history = await run.load();
    expect(history?.read.state).toBe("cut");
    expect(history?.origins).toHaveLength(1);
    expect(run.logged("History was cut")).toEqual([
      { analysisId: smallFeatureAnalysis.id, after: "git-timeout", filesRead: 1, filesLeft: 9 },
    ]);
  });

  it("goes on without a file git fails on, and without Jira when it fails", async () => {
    const tickets = new FakeTicketSource({ clock: new FixedClock() });
    tickets.failNext({ kind: "network", message: "Jira is down" });
    const paths = ["config/app.yaml", "config/gone.yaml"];
    const run = setup({
      clones: { [DIR]: clone({ failing: ["config/gone.yaml"] }) },
      tickets,
    });
    await run.read({
      ...smallFeatureAnalysis,
      files: [...smallFeatureAnalysis.files, fileAt(paths[1] ?? "", 1)],
    });
    const history = await run.load();
    expect(history?.read.state).toBe("read");
    expect(history?.origins).toHaveLength(1);
    expect(history?.tickets.size).toBe(0);
    expect(run.logged("Couldn't read line history")).toEqual([
      {
        analysisId: smallFeatureAnalysis.id,
        step: "git",
        kind: "failed",
        message: "git failed on a changed file",
      },
      {
        analysisId: smallFeatureAnalysis.id,
        step: "jira",
        kind: "network",
        message: "Jira is down",
      },
    ]);
  });

  it("asks nothing of Jira when it isn't configured", async () => {
    const tickets = new FakeTicketSource({ configured: false });
    const run = setup({ tickets });
    await run.read();
    expect(tickets.summaryCalls).toEqual([]);
    expect((await run.lineHistoryStore.load(smallFeatureAnalysis.id, null))?.pastChanges.size).toBe(
      2,
    );
  });

  it("never throws: a store that fails is a warning", async () => {
    const store = new InMemoryLineHistoryStore();
    store.save = async () => {
      throw new Error("the disk is full");
    };
    const run = setup({ store });
    await expect(run.read()).resolves.toBeUndefined();
    expect(run.logged("Couldn't read line history")).toEqual([
      {
        analysisId: smallFeatureAnalysis.id,
        step: "store",
        kind: "internal",
        message: "the disk is full",
      },
    ]);
  });
});

describe("fitting a run's input", () => {
  const given = {
    given: true,
    bytes: 4000,
    block: {
      pastChanges: [
        {
          commit: sha("a"),
          merged: "2025-03",
          pullRequest: 812,
          tickets: [],
          summary: "x".repeat(200_000),
        },
      ],
      hunks: [],
      rangesCut: 0,
      pastChangesCut: 0,
    },
  } as const;
  const input = { ...smallFeatureInput, lineHistory: given };

  it("leaves history out before the callers, and says it didn't fit", async () => {
    const withoutHistory = { ...input, lineHistory: { given: false, why: "did-not-fit" } as const };
    // The fake counts a token per 4 characters of the input as JSON.
    const tokens = Math.ceil(JSON.stringify(withoutHistory).length / 4);
    const model = new FakeAnalysisModel({ maxInputTokens: tokens });
    const fitted = await fitToModel(model, input);
    expect(fitted.ok && fitted.value.input.lineHistory).toEqual({
      given: false,
      why: "did-not-fit",
    });
    expect(fitted.ok && fitted.value.warnings).toEqual([]);
  });
});
