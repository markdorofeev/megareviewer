import { describe, expect, it } from "vitest";
import { HunkId, parseUnifiedDiff } from "../../domain/diff/index.ts";
import {
  type Analysis,
  analysisId,
  type FixCheck,
  type ReviewThread,
  sinceLastReview,
} from "../../domain/review/index.ts";
import { err, ok } from "../../domain/shared/index.ts";
import {
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
  type FixCheckEvent,
} from "../events/index.ts";
import type { CheckedThread, FixCheckInput } from "../ports/index.ts";
import {
  FakeCheckoutDiffs,
  FakeCodeParser,
  FakeCodeSearch,
  FakeFixChecker,
  FakeGitHost,
  FakeLineHistory,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakePullRequestHistory,
  FakeRepositoryCopies,
  FakeReviewThreads,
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
  smallFeature,
  smallFeatureAnalysis,
  smallFeatureLastReview,
  smallFeaturePushed,
  smallFeaturePushedFiles,
} from "../testing/index.ts";
import { createUseCases } from "./create-use-cases.ts";
import {
  fixCheckInputOf,
  INTERRUPTED_CHECK,
  NO_MODEL,
  OWN_INPUT,
  OWN_INPUT_TOKENS,
  ownChangesTooLarge,
  planFixChecks,
  writtenLines,
} from "./fix-checks.ts";

const { ref } = smallFeature.pullRequest;
const sam = { id: "sam-ortiz", name: "Sam Ortiz" };
const dana = { id: "dana-kim", name: "Dana Kim" };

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

const thread = (
  id: string,
  path: string,
  line: number,
  author = sam,
  createdAt = "2026-10-21T09:00:00Z",
): ReviewThread => ({
  id,
  path,
  side: "new",
  line,
  startLine: null,
  originalLine: line,
  resolved: false,
  resolvedBy: null,
  outdated: false,
  can: { reply: true, resolve: true },
  comments: [
    { id: `${id}-1`, author, body: `About ${path}`, createdAt, originalCommit: null },
    {
      id: `${id}-2`,
      author: dana,
      body: "Done",
      createdAt: "2026-10-21T11:00:00Z",
      originalCommit: null,
    },
  ],
});

/** The TTL line, which the push changed; a line the push left as it was; others' and later ones. */
const TTL = thread("PRRT_ttl", "src/services/receipts.ts", 4);
const ROUTE = thread("PRRT_route", "src/routes/orders.ts", 15);
const THEIRS = thread("PRRT_theirs", "src/routes/orders.ts", 16, dana);
const LATER = thread("PRRT_later", "src/routes/orders.ts", 17, sam, "2026-10-21T10:00:00Z");

const OPTION = fakeModelOption();

const setup = async (
  options: {
    readonly lastOption?: boolean;
    readonly available?: boolean;
    readonly threads?: readonly ReviewThread[];
    readonly headFiles?: Readonly<Record<string, string>>;
    readonly description?: string;
    readonly capacity?: number;
  } = {},
) => {
  const history = new FakePullRequestHistory({ host: "github" });
  history.setLastReview(ref, null);
  const store = new InMemoryAnalysisStore();
  const logger = new RecordingLogger();
  const checker = new FakeFixChecker({
    transcripts: true,
    ...(options.capacity === undefined ? {} : { capacity: options.capacity }),
  });
  const models = new FakeModelCatalog({
    fixChecker: checker,
    options: [
      {
        ...OPTION,
        available: options.available ?? true,
        reason: options.available === false ? "Not signed in" : null,
      },
    ],
  });
  const host = new FakeGitHost({ host: "github", user: sam, fixtures: [smallFeature] });
  host.setFiles(ref.repo, smallFeaturePushed.headSha, {
    ...smallFeaturePushed.headFiles,
    ...options.headFiles,
  });
  const threads = new FakeReviewThreads({ host: "github", user: sam });
  threads.setThreads(ref, { threads: [...(options.threads ?? [TTL, ROUTE, THEIRS, LATER])] });
  const fixCheckEvents = createFixCheckEvents();
  const transcripts = new InMemoryTranscriptStore();
  const useCases = createUseCases(
    {
      hosts: { github: host },
      threads: { github: threads },
      statuses: {},
      pullRequestHistory: { github: history },
      checkoutDiffs: new FakeCheckoutDiffs(),
      tickets: new FakeTicketSource(),
      models,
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
      parser: new FakeCodeParser(),
      codeSearch: new FakeCodeSearch(),
      events: createAnalysisEvents(),
      clarificationEvents: createClarificationEvents(),
      fixCheckEvents,
      clock: new FixedClock("2026-10-21T12:00:00Z"),
      logger,
    },
    { version: "1.2.3" },
  );
  await store.saveAnalysis(
    options.description === undefined
      ? pushed
      : {
          ...pushed,
          pullRequest: pushed.pullRequest && {
            ...pushed.pullRequest,
            description: options.description,
          },
        },
  );
  await store.saveAnalysis(smallFeatureAnalysis);
  await store.recordPublication(smallFeatureAnalysis.id, {
    number: 1,
    id: null,
    receipt: { url: null, publishedAt: smallFeatureLastReview.at, postedCommentIds: {} },
  });
  if (options.lastOption ?? true) await store.recordModelOption(OPTION.id);
  const seen: FixCheckEvent[] = [];
  fixCheckEvents.subscribe(pushed.id, (event) => seen.push(event));
  /** Resolves once no check of the analysis runs. */
  const idle = () =>
    new Promise<void>((resolve) => {
      if (!useCases.checkingFixes(pushed.id)) resolve();
      fixCheckEvents.subscribe(pushed.id, (event) => {
        if (event.type === "idle") resolve();
      });
    });
  return { useCases, store, checker, logger, seen, idle, transcripts, host, id: pushed.id };
};

const head = smallFeatureLastReview.headSha;

const value = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }) => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe("checkFixes", () => {
  it("answers the facts of the reviewer's threads at once, and checks each in the background", async () => {
    const { useCases, checker, store, seen, idle, transcripts, id } = await setup();
    checker.scriptFor(
      TTL.path,
      ok({
        verdict: "addressed",
        reason: "The TTL is half an hour now.",
        lines: [{ path: TTL.path, side: "new", startLine: 4, line: 4 }],
      }),
    );
    checker.scriptFor(
      ROUTE.path,
      ok({
        verdict: "addressed",
        reason: "Says it's done.",
        lines: [{ path: ROUTE.path, side: "new", startLine: 30, line: 30 }],
      }),
    );
    const view = value(await useCases.checkFixes(id));
    expect(view.lastReviewHead).toBe(head);
    expect(view.unchecked).toBeNull();
    expect(
      view.threads.map(({ threadId, facts, check }) => [threadId, facts, check?.state]),
    ).toEqual([
      [TTL.id, { touched: true, tested: null }, "checking"],
      [ROUTE.id, { touched: false, tested: null }, "checking"],
    ]);

    await idle();
    const stored = await store.getFixChecks(id, head);
    const byThread = new Map(stored.map((check) => [check.threadId, check]));
    expect(byThread.get(TTL.id)).toMatchObject({
      state: "done",
      verdict: "addressed",
      lines: [{ path: TTL.path, startLine: 4 }],
      call: { pass: "fix-check", outcome: "ok", problems: [] },
      usage: { pass: "fix-check", cacheReadTokens: 3_200 },
    });
    // Its line isn't in the delta or on the thread: dropped, and the addressed is unclear.
    expect(byThread.get(ROUTE.id)).toMatchObject({
      state: "done",
      verdict: "unclear",
      lines: [],
      call: { outcome: "problems" },
    });
    expect(byThread.get(ROUTE.id)?.call?.problems).toHaveLength(2);
    expect(seen.filter((event) => event.type === "check")).toHaveLength(2);
    expect(seen.at(-1)).toEqual({ type: "idle" });
    // Each call's transcript is kept apart, though they started at the same time.
    const kept = stored.map((check) => check.call?.transcript);
    expect(new Set(kept).size).toBe(2);
    for (const transcript of kept) {
      expect(await transcripts.read(id, transcript ?? "none-1-1")).not.toBeNull();
    }
  });

  it("notes a range it clipped on the call, without counting it a problem", async () => {
    const { useCases, checker, store, idle, id } = await setup({ threads: [TTL] });
    checker.scriptFor(
      TTL.path,
      ok({
        verdict: "addressed",
        reason: "The TTL is half an hour now.",
        lines: [{ path: TTL.path, side: "new", startLine: 3, line: 5 }],
      }),
    );
    await useCases.checkFixes(id);
    await idle();
    const [check] = await store.getFixChecks(id, head);
    expect(check).toMatchObject({
      verdict: "addressed",
      lines: [{ path: TTL.path, startLine: 4, line: 4 }],
      call: { outcome: "ok", problems: [] },
    });
    expect(check?.call?.notes).toEqual([
      expect.stringMatching(
        /^Clipped src\/services\/receipts\.ts:3-5 \(new\) to src\/services\/receipts\.ts:4 \(new\)/,
      ),
    ]);
  });

  it("gives each call the shared input and its thread, with whose words are whose", async () => {
    const { useCases, checker, idle, id } = await setup();
    await useCases.checkFixes(id);
    await idle();
    const [first] = checker.calls;
    expect(first?.input.pullRequest.title).toBe(smallFeature.pullRequest.title);
    expect(first?.input.hunks.map((hunk) => [hunk.hunk.path, hunk.class])).toEqual([
      ["src/services/receipts.ts", "changed"],
    ]);
    expect(first?.input.files.map((file) => file.path).sort()).toEqual([
      "src/routes/orders.ts",
      "src/services/receipts.ts",
    ]);
    expect(first?.input.files.every((file) => file.content !== null)).toBe(true);
    expect(first?.thread).toMatchObject({
      path: TTL.path,
      lines: { start: 4, end: 4 },
      linesThen: ["const RECEIPT_TTL_MS = 60 * 60 * 1000;"],
      comments: [
        { author: "Sam Ortiz", reviewer: true, body: `About ${TTL.path}` },
        { author: "Dana Kim", reviewer: false, body: "Done" },
      ],
    });
  });

  it("starts the other threads once the first is answering", async () => {
    const { useCases, checker, idle, id } = await setup();
    const release = checker.hold();
    await useCases.checkFixes(id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The fake says it's answering as it starts, so both are under way.
    expect(checker.calls).toHaveLength(2);
    release();
    await idle();
  });

  it("starts nothing again for an analysis and last review it checks or checked", async () => {
    const { useCases, checker, idle, id } = await setup();
    const release = checker.hold();
    const first = value(await useCases.checkFixes(id));
    const again = value(await useCases.checkFixes(id));
    expect(again.threads.map((one) => one.check?.state)).toEqual(["checking", "checking"]);
    expect(again.threads.map((one) => one.check?.startedAt)).toEqual(
      first.threads.map((one) => one.check?.startedAt),
    );
    release();
    await idle();
    const done = value(await useCases.checkFixes(id));
    expect(done.threads.map((one) => one.check?.state)).toEqual(["done", "done"]);
    expect(checker.calls).toHaveLength(2);
  });

  it("checks only a thread it hadn't, when one more is the reviewer's", async () => {
    const { useCases, checker, idle, id } = await setup({ threads: [TTL] });
    await useCases.checkFixes(id);
    await idle();
    expect(checker.calls).toHaveLength(1);
  });

  it("answers the facts alone, and why, with no model ever chosen", async () => {
    const { useCases, checker, store, id } = await setup({ lastOption: false });
    const view = value(await useCases.checkFixes(id));
    expect(view.unchecked).toBe(NO_MODEL);
    expect(view.threads.map((one) => [one.facts.touched, one.check])).toEqual([
      [true, null],
      [false, null],
    ]);
    expect(checker.calls).toEqual([]);
    expect(await store.getFixChecks(id)).toEqual([]);
  });

  it("answers the facts alone, and why, with the option unable to run", async () => {
    const unavailable = await setup({ available: false });
    expect(value(await unavailable.useCases.checkFixes(unavailable.id)).unchecked).toMatch(
      /can't run/,
    );
    expect(unavailable.checker.calls).toEqual([]);
  });

  it("answers nothing without a delta", async () => {
    const { useCases, store, checker } = await setup();
    await store.saveAnalysis(smallFeatureAnalysis);
    expect(value(await useCases.checkFixes(smallFeatureAnalysis.id))).toEqual({
      lastReviewHead: null,
      threads: [],
      unchecked: null,
    });
    expect(checker.calls).toEqual([]);
  });

  it("is not-found for an analysis it doesn't have", async () => {
    const { useCases } = await setup();
    const missing = await useCases.checkFixes(
      analysisId({ ...pushedKey, headSha: "6".repeat(40) }),
    );
    expect(missing).toMatchObject({ ok: false, error: { code: "not-found" } });
  });

  it("writes a failed call down as failed, with why", async () => {
    const { useCases, checker, store, idle, id } = await setup({ threads: [TTL] });
    checker.script(err({ kind: "network", message: "socket hang up" }));
    await useCases.checkFixes(id);
    await idle();
    const [failed] = await store.getFixChecks(id, head);
    expect(failed).toMatchObject({
      state: "failed",
      verdict: null,
      error: "socket hang up",
      call: { outcome: "failed", error: { kind: "network" } },
    });
  });
});

describe("an outdated thread's lines then", () => {
  const WRITTEN = "c".repeat(40);
  /** The route's thread as GitHub gives it once the push changed its line: no line now. */
  const outdated = (originalCommit: string | null): ReviewThread => ({
    ...ROUTE,
    line: null,
    outdated: true,
    originalLine: 3,
    comments: ROUTE.comments.map((comment, at) =>
      at === 0 ? { ...comment, originalCommit } : comment,
    ),
  });

  it("are the line it was written on, at its first comment's commit, said to be older", async () => {
    const { useCases, checker, host, idle, id } = await setup({ threads: [outdated(WRITTEN)] });
    host.setFiles(pushed.key.ref.repo, WRITTEN, {
      [ROUTE.path]: "one\ntwo\nthe line then\nfour\n",
    });
    await useCases.checkFixes(id);
    await idle();
    expect(checker.calls[0]?.thread).toMatchObject({
      lines: null,
      linesThen: ["the line then"],
      linesThenWritten: true,
    });
  });

  it("are as the last review had them when the comment was written on its head", async () => {
    const { useCases, checker, host, idle, id } = await setup({ threads: [outdated(head)] });
    host.setFiles(pushed.key.ref.repo, head, { [ROUTE.path]: "one\ntwo\nthe line then\n" });
    await useCases.checkFixes(id);
    await idle();
    expect(checker.calls[0]?.thread.linesThen).toEqual(["the line then"]);
    expect(checker.calls[0]?.thread.linesThenWritten).toBeUndefined();
  });

  it("are none where the host keeps no commit, as Bitbucket doesn't, and the thread is still checked", async () => {
    const { useCases, checker, store, idle, id } = await setup({ threads: [outdated(null)] });
    await useCases.checkFixes(id);
    await idle();
    expect(checker.calls[0]?.thread).toMatchObject({ lines: null, linesThen: null });
    expect((await store.getFixChecks(id, head))[0]?.state).toBe("done");
  });

  it("are none when the file can't be read at that commit", () => {
    expect(writtenLines(outdated(WRITTEN), null)).toBeNull();
    expect(writtenLines(outdated(WRITTEN), "only one line\n")).toBeNull();
    expect(writtenLines({ ...outdated(WRITTEN), side: "old" }, "a\nb\nc\n")).toBeNull();
  });
});

describe("planFixChecks", () => {
  const file = (path: string, size: number) => ({
    path,
    content: "x".repeat(size),
    leftOut: null,
  });
  /** A changed hunk on `path` whose one added line is `size` characters, with the newline. */
  const change = (path: string, size: number, at = 1) => ({
    hunk: {
      id: HunkId.parse(`h_${Buffer.from(path).toString("hex").padEnd(16, "0").slice(0, 16)}`),
      path,
      oldStart: at,
      oldLines: 0,
      newStart: at,
      newLines: 1,
      sectionHeading: null,
      lines: [
        {
          kind: "add" as const,
          oldLine: null,
          newLine: at,
          text: "y".repeat(size - 1),
          noNewlineAtEnd: false,
        },
      ],
    },
    class: "new" as const,
    interdiff: null,
  });
  const input = (
    files: ReturnType<typeof file>[],
    hunks: ReturnType<typeof change>[] = [],
  ): FixCheckInput => ({
    pullRequest: { title: "T", description: "D" },
    hunks,
    files,
  });
  const thread: CheckedThread = {
    path: "a.ts",
    side: "new",
    lines: { start: 1, end: 1 },
    linesThen: null,
    comments: [{ author: "sam", reviewer: true, body: "Why?" }],
  };
  const holding = (capacity: number) => new FakeFixChecker({ capacity });

  it("gives every thread the shared input when it fits", () => {
    const whole = input([file("a.ts", 10)]);
    expect(planFixChecks(whole, [thread, thread], holding(100))).toEqual([
      { kind: "shared", input: whole },
      { kind: "shared", input: whole },
    ]);
  });

  it("gives a thread it doesn't fit its own: its file and changes, then others smallest first while they fit", () => {
    const whole = input(
      [file("a.ts", 30), file("b.ts", 30)],
      [change("big.ts", 50), change("a.ts", 10), change("small.ts", 5), change("mid.ts", 20)],
    );
    // T, D, a.ts and its change, its comment: 45; small.ts's change, then mid.ts's, fit in 75.
    const [plan] = planFixChecks(whole, [thread], holding(75));
    expect(plan?.kind).toBe("own");
    if (plan?.kind !== "own") return;
    expect(plan.input.files).toEqual([file("a.ts", 30)]);
    expect(plan.input.hunks.map(({ hunk }) => hunk.path)).toEqual(["a.ts", "small.ts", "mid.ts"]);
    expect(plan.input.leftOutChanges).toEqual(["big.ts"]);
  });

  it("caps the other files' changes, but always sends the thread's own file and changes that fit", () => {
    const own = OWN_INPUT_TOKENS;
    const whole = input([file("a.ts", own)], [change("a.ts", 10), change("b.ts", 10)]);
    // The shared input is 10 over what the checker holds; the thread's own file and change, 6 over the cap.
    const [plan] = planFixChecks(whole, [thread], holding(own + 20));
    expect(plan?.kind).toBe("own");
    if (plan?.kind !== "own") return;
    expect(plan.input.files).toEqual([file("a.ts", own)]);
    expect(plan.input.hunks.map(({ hunk }) => hunk.path)).toEqual(["a.ts"]);
    expect(plan.input.leftOutChanges).toEqual(["b.ts"]);
  });

  it("leaves out the thread's own file when only its changes fit, and says so", () => {
    const whole = input([file("a.ts", 300)], [change("a.ts", 10), change("b.ts", 10)]);
    const [plan] = planFixChecks(whole, [thread], holding(30));
    expect(plan).toEqual({
      kind: "own",
      input: {
        ...whole,
        hunks: [change("a.ts", 10), change("b.ts", 10)],
        files: [{ path: "a.ts", content: null, leftOut: "too-large" }],
        leftOutChanges: [],
      },
    });
  });

  it("fails a thread when even the changes on its own file don't fit", () => {
    const whole = input([file("a.ts", 10)], [change("a.ts", 500), change("b.ts", 1)]);
    expect(planFixChecks(whole, [thread], holding(100))).toEqual([
      { kind: "failed", error: ownChangesTooLarge("a.ts") },
    ]);
  });
});

describe("fixCheckInputOf", () => {
  const parsed = (diff: string) => {
    const files = parseUnifiedDiff(diff);
    if (!files.ok) throw new Error("Bad diff");
    return files.value;
  };
  const then = parsed(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -1,3 +1,3 @@
 export function charge(amount) {
-  return pay(amount);
+  return pay(amount * 2);
 }
`);
  const now = parsed(`diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,1 +1,2 @@
 a
+b
`);
  const delta = sinceLastReview(
    { headSha: "a".repeat(40), at: "2026-12-10T10:00:00Z", source: "host" },
    then,
    now,
  );

  it("reads the delta's hunks, its gone hunks against the head, and the threads' files", () => {
    if (delta === null) throw new Error("No delta");
    const contents = new Map([
      ["src/charge.ts", "export function charge(amount) {\n  return pay(amount);\n}\n"],
      ["src/other.ts", "a\nb\n"],
    ]);
    const { input, gone } = fixCheckInputOf(
      { title: "T", description: "D" },
      now,
      delta,
      ["src/charge.ts", "src/charge.ts", "src/gone.ts"],
      contents,
    );
    expect(input.hunks.map((one) => [one.hunk.path, one.class])).toEqual([
      ["src/other.ts", "new"],
      ["src/charge.ts", "gone"],
    ]);
    expect(input.hunks[1]?.interdiff?.filter((line) => line.kind !== "context")).toEqual([
      expect.objectContaining({ kind: "del", text: "  return pay(amount * 2);" }),
      expect.objectContaining({ kind: "add", newLine: 2, text: "  return pay(amount);" }),
    ]);
    expect(gone.map((one) => one.hunk.id)).toEqual(delta.gone.map((hunk) => hunk.id));
    expect(input.files).toEqual([
      { path: "src/charge.ts", content: contents.get("src/charge.ts"), leftOut: null },
      { path: "src/gone.ts", content: null, leftOut: "unreadable" },
    ]);
  });
});

describe("a thread on a file the push deleted", () => {
  const parsed = (diff: string) => {
    const files = parseUnifiedDiff(diff);
    if (!files.ok) throw new Error("Bad diff");
    return files.value;
  };
  const lastReview = {
    headSha: "a".repeat(40),
    at: "2026-12-10T10:00:00Z",
    source: "host",
  } as const;
  const leftOutOf = (then: string, now: string, path: string) => {
    const files = parsed(now);
    const delta = sinceLastReview(lastReview, parsed(then), files);
    if (delta === null) throw new Error("No delta");
    return fixCheckInputOf({ title: "T", description: "D" }, files, delta, [path], new Map()).input
      .files[0]?.leftOut;
  };

  it("reads as deleted when the PR deletes it now", () => {
    const then = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
 a
-b
+c
`;
    const now = `diff --git a/src/a.ts b/src/a.ts
deleted file mode 100644
--- a/src/a.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
`;
    expect(leftOutOf(then, now, "src/a.ts")).toBe("deleted");
  });

  it("reads as deleted when the PR added it and the push took it out", () => {
    const then = `diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,1 @@
+a
`;
    const now = `diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,1 +1,2 @@
 a
+b
`;
    expect(leftOutOf(then, now, "src/new.ts")).toBe("deleted");
    // A file the PR doesn't change isn't deleted: it just isn't read.
    expect(leftOutOf(then, now, "src/untouched.ts")).toBe("unreadable");
  });
});

describe("checkFixes on a large file", () => {
  it("gives each thread an input of its own when the shared one is too large, and records it", async () => {
    // The routes' file, too large for the shared input, and for its own with its changes.
    const huge = "// filler\n".repeat(100_000);
    const { useCases, checker, store, idle, id } = await setup({
      headFiles: { [ROUTE.path]: huge },
      capacity: 500_000,
    });
    await useCases.checkFixes(id);
    await idle();
    const stored = await store.getFixChecks(id, head);
    expect(stored.find((one) => one.threadId === ROUTE.id)?.call).toMatchObject({
      outcome: "problems",
      problems: [`Left out of the input as too large for the model: ${ROUTE.path}`],
      notes: [OWN_INPUT],
    });
    // Its own input is how the server read it, not something wrong with the answer.
    expect(stored.find((one) => one.threadId === TTL.id)?.call).toMatchObject({
      outcome: "ok",
      problems: [],
      notes: [OWN_INPUT],
    });
    expect(stored.map((one) => one.state)).toEqual(["done", "done"]);
    const byPath = new Map(checker.calls.map((call) => [call.thread.path, call.input] as const));
    expect(byPath.get(TTL.path)?.files.map((one) => one.path)).toEqual([TTL.path]);
    expect(byPath.get(ROUTE.path)?.files).toEqual([
      { path: ROUTE.path, content: null, leftOut: "too-large" },
    ]);
  });

  it("fails every thread when even each one's own changes don't fit", async () => {
    const huge = "x".repeat(500_001);
    const { useCases, checker, store, seen, idle, id } = await setup({
      description: huge,
      capacity: 500_000,
    });
    await useCases.checkFixes(id);
    await idle();
    const stored = await store.getFixChecks(id, head);
    expect(stored.map((one) => [one.state, one.error])).toEqual(
      expect.arrayContaining([
        ["failed", ownChangesTooLarge(TTL.path)],
        ["failed", ownChangesTooLarge(ROUTE.path)],
      ]),
    );
    expect(checker.calls).toEqual([]);
    expect(seen.at(-1)).toEqual({ type: "idle" });
  });
});

describe("recheckFix", () => {
  it("checks one thread again, alone", async () => {
    const { useCases, checker, store, idle, id } = await setup();
    checker.script(err({ kind: "network", message: "socket hang up" }));
    await useCases.checkFixes(id);
    await idle();
    checker.scriptFor(TTL.path, ok({ verdict: "partly", reason: "Half of it.", lines: [] }));
    const check = value(await useCases.recheckFix(id, TTL.id));
    expect(check.state).toBe("checking");
    await idle();
    expect(checker.calls.map((call) => call.thread.path)).toEqual([TTL.path, ROUTE.path, TTL.path]);
    const stored = await store.getFixChecks(id, head);
    expect(stored.find((one) => one.threadId === TTL.id)).toMatchObject({
      state: "done",
      verdict: "partly",
    });
  });

  it("refuses a thread being checked, one that isn't the reviewer's, and no model", async () => {
    const { useCases, checker, idle, id } = await setup();
    const release = checker.hold();
    await useCases.checkFixes(id);
    expect(await useCases.recheckFix(id, TTL.id)).toMatchObject({ error: { code: "conflict" } });
    expect(await useCases.recheckFix(id, THEIRS.id)).toMatchObject({
      error: { code: "not-found" },
    });
    release();
    await idle();
    const none = await setup({ lastOption: false });
    expect(await none.useCases.recheckFix(none.id, TTL.id)).toMatchObject({
      error: { code: "model-unavailable", message: NO_MODEL },
    });
  });
});

describe("storedFixChecks and failInterruptedFixChecks", () => {
  it("lists the checks of the current last review, and fails those left checking", async () => {
    const { useCases, store, id } = await setup();
    const left: FixCheck = {
      threadId: TTL.id,
      lastReviewHead: head,
      state: "checking",
      verdict: null,
      reason: null,
      lines: [],
      error: null,
      startedAt: "2026-10-21T11:00:00Z",
      endedAt: null,
      call: null,
      usage: null,
    };
    await store.saveFixCheck(id, left);
    await store.saveFixCheck(id, { ...left, lastReviewHead: "9".repeat(40) });
    expect(value(await useCases.storedFixChecks(id))).toEqual([left]);
    expect(await useCases.failInterruptedFixChecks()).toBe(2);
    expect(value(await useCases.storedFixChecks(id))).toEqual([
      { ...left, state: "failed", error: INTERRUPTED_CHECK, endedAt: "2026-10-21T12:00:00.000Z" },
    ]);
  });
});
