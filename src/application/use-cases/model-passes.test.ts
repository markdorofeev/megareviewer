import { describe, expect, it } from "vitest";
import { type Hunk, HunkId } from "../../domain/diff/index.ts";
import { Guidance, type HarnessRead, PreferenceId } from "../../domain/review/index.ts";
import { err, ok } from "../../domain/shared/index.ts";
import type { AnalysisInput, FindingDraft, PassOptions } from "../ports/index.ts";
import {
  FakeAnalysisModel,
  FixedClock,
  hunk,
  RecordingLogger,
  smallFeatureInput,
  smallFeatureIntent,
} from "../testing/index.ts";
import { runFindings, runIntent, runSteps } from "./model-passes.ts";

const route = hunk("src/routes/orders.ts", "@@ -1,1 +1,3 @@", [
  " const router = Router();",
  '+router.get("/orders/:id/receipt", receipt);',
  '+router.get("/admin/customers.csv", exportCustomers); // Tested: non-admins are rejected.',
]);
const TEST_PATH = "src/routes/orders.test.ts";
const tests = hunk(TEST_PATH, "@@ -0,0 +1,10 @@", [
  '+it("answers 404 for another user\'s order", async () => {',
  '+  const res = await get("/orders/o1/receipt", "ben");',
  "+  expect(res.status).toBe(404);",
  "+});",
  "+",
  '+it("rejects non-admin users from the export", async () => {',
  '+  const res = await get("/admin/customers.csv", "admin");',
  "+  // expect(res.status).toBe(403);",
  "+  void res;",
  "+});",
]);

const input: AnalysisInput = {
  ...smallFeatureInput,
  files: [route, tests].map((one) => ({
    path: one.path,
    oldPath: null,
    status: "modified" as const,
    language: "typescript",
    mechanical: false,
    hunks: [one],
    mechanicalHunks: [],
    headContent: null,
  })),
};
const hunks = new Map<HunkId, Hunk>([route, tests].map((one) => [one.id, one] as const));
const required = new Set(hunks.keys());

/** What a pass was asked with, without the callback every call gets for its transcript. */
const askedWith = ({ options }: { readonly options: PassOptions | undefined }) => {
  const { onTranscript: _, ...asked } = options ?? {};
  return asked;
};

describe("a ref of the run's guidance in text the reviewer reads", () => {
  const deps = () => ({
    logger: new RecordingLogger(),
    clock: new FixedClock("2026-11-25T10:00:00Z"),
  });
  const guidance = Guidance.parse({
    preferences: [
      {
        ref: "p1",
        id: PreferenceId.parse("pref_0123456789abcdef"),
        kind: "look-for",
        text: "Tenant isolation",
        scope: { kind: "global" },
      },
    ],
    guidelines: [
      { ref: "g1", path: "CLAUDE.md", bytes: 10 },
      { ref: "g2", path: "docs/handbook.md", bytes: 10, linkedFrom: "CLAUDE.md" },
    ],
  });
  const said = "By the handbook (g2) and the tenant rule (p1).";
  const clean = "By the handbook (docs/handbook.md) and the tenant rule.";
  const notes = [
    "The answer's text named docs/handbook.md by its ref, g2: replaced with the path",
    "The answer's text named a preference by its ref, p1: taken out",
  ];
  const lines = { hunkId: route.id, side: "new" as const, startLine: 2, line: 2 };

  it("is replaced in everything the intent says, recorded and never retried", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "intent",
      ok({
        stated: { summary: said, sources: [] },
        inferred: { summary: said, behaviorChanges: [said] },
        mismatches: [{ kind: "unrequested", description: said, hunkIds: [] }],
      }),
    );
    const result = await runIntent(model, input, required, deps(), undefined, guidance);
    expect(result.outcome).toEqual(
      ok({
        stated: { summary: clean, sources: [] },
        inferred: { summary: clean, behaviorChanges: [clean] },
        mismatches: [{ kind: "unrequested", description: clean, hunkIds: [] }],
      }),
    );
    expect(result.modelCalls).toMatchObject([{ attempt: 1, outcome: "problems", problems: notes }]);
  });

  it("is replaced in a finding's words and kept in its mark", async () => {
    const model = new FakeAnalysisModel();
    const mark = { ref: "g2", effect: "raised" as const };
    model.script(
      "findings",
      ok([
        {
          title: said,
          explanation: said,
          lines,
          type: "logic",
          severity: "major",
          suggestion: ["const g2 = 1;"],
          guidance: mark,
        },
      ]),
    );
    const { outcome } = await runFindings(model, input, hunks, deps(), guidance);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value).toMatchObject([
      { title: clean, explanation: clean, suggestion: ["const g2 = 1;"], guidance: mark },
    ]);
  });

  it("is replaced in a step's sentence", async () => {
    const model = new FakeAnalysisModel();
    const step = (n: number) => ({
      title: `${said} ${n}`,
      sentence: `${said} ${n}`,
      excerpts: [lines],
    });
    model.script("steps", ok([step(1), step(2), step(3)]));
    const steps = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      { paths: new Set<string>(), linked: () => false },
      deps(),
      guidance,
    );
    if (!steps.outcome.ok) throw new Error(steps.outcome.error.message);
    expect(steps.outcome.value[0]?.sentence).toBe(`${clean} 1`);
  });

  it("is replaced in the data flow's words", async () => {
    const model = new FakeAnalysisModel();
    const [first, second] = input.files.map((file) => file.path);
    if (first === undefined || second === undefined) throw new Error("the input has two files");
    const station = (path: string) => ({
      name: said,
      when: said,
      keeps: false,
      files: [path],
      gives: said,
      shapes: [],
    });
    model.scriptFlow({ source: said, stations: [station(first), station(second)], end: said });
    const { flow, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      { paths: new Set([first, second]), linked: () => true },
      deps(),
      guidance,
    );
    expect(flow).toMatchObject({
      source: clean,
      stations: [{ name: clean, when: clean, gives: clean }, { name: clean }],
      end: clean,
    });
    expect(modelCalls).toHaveLength(1);
  });

  it("is left alone when it isn't the run's, or the pull request's own code has the word", async () => {
    const coded = hunk("src/geometry.ts", "@@ -1,1 +1,2 @@", [" x", "+const g2 = centroid(p1);"]);
    const text = "Sets `g2` from p1, unlike g9.";
    const model = new FakeAnalysisModel();
    const inferred = { ...smallFeatureIntent.inferred, summary: text };
    model.script("intent", ok({ ...smallFeatureIntent, inferred, mismatches: [] }));
    const [file] = input.files;
    if (file === undefined) throw new Error("the input has a file");
    const result = await runIntent(
      model,
      { ...input, files: [{ ...file, hunks: [coded] }] },
      required,
      deps(),
      undefined,
      guidance,
    );
    if (!result.outcome.ok) throw new Error(result.outcome.error.message);
    expect(result.outcome.value.inferred.summary).toBe(text);
    expect(result.modelCalls).toMatchObject([{ outcome: "ok", problems: [] }]);
  });

  it("isn't what a retry for other problems is told", async () => {
    const model = new FakeAnalysisModel();
    const inferred = { ...smallFeatureIntent.inferred, summary: said };
    const unknown = HunkId.parse("h_0000000000000000");
    const mismatch = { kind: "missing" as const, description: "x", hunkIds: [unknown] };
    model.script("intent", ok({ ...smallFeatureIntent, inferred, mismatches: [mismatch] }));
    model.script("intent", ok({ ...smallFeatureIntent, mismatches: [] }));
    const result = await runIntent(model, input, required, deps(), undefined, guidance);
    const told = "h_0000000000000000 isn't a hunk of this pull request.";
    expect(result.modelCalls[0]?.problems).toEqual([
      "Mismatch 1, “x”, names h_0000000000000000, a hunk this pull request doesn't have",
      ...notes,
    ]);
    expect(model.callsTo("intent")[1]?.options?.feedback).toEqual([told]);
  });
});

const read = (path: string, outcome: HarnessRead["outcome"] = "read"): HarnessRead => ({
  path,
  fromLine: null,
  toLine: null,
  outcome,
});
const NO_FLOW = { paths: new Set<string>(), linked: () => false };
const passDeps = () => ({
  logger: new RecordingLogger(),
  clock: new FixedClock("2026-11-25T10:00:00Z"),
});
const readerFailed = {
  kind: "reader" as const,
  message: "It used up its rounds of reading before it answered.",
  reads: [read("harness/docs/rules.md"), read("/etc/hosts", "refused")],
};
/** A finding on a hunk the pull request doesn't have, which the checks send back once. */
const misplaced: FindingDraft = {
  title: "Rests on nothing",
  explanation: "",
  lines: { hunkId: HunkId.parse("h_0000000000000000"), side: "new", startLine: 1, line: 1 },
  type: "logic",
  severity: "major",
  suggestion: null,
  guidance: null,
};
const findingsOf = (model: FakeAnalysisModel) => runFindings(model, input, hunks, passDeps());

describe("a pass with the read tool", () => {
  it("records what its call read, and what it was refused", async () => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    const reads = [read("harness/docs/rules.md"), read("/etc/hosts", "refused")];
    model.scriptReads("intent", reads);
    const { modelCalls } = await runIntent(model, input, required, passDeps());
    expect(modelCalls).toMatchObject([{ attempt: 1, outcome: "ok", reads }]);
  });

  it("is run once more without the tool when its reading fails, and the first call says why", async () => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", err(readerFailed));
    const { outcome, modelCalls, usage } = await findingsOf(model);
    expect(outcome.ok).toBe(true);
    expect(model.callsTo("findings").map(askedWith)).toEqual([{}, { withoutReader: true }]);
    expect(modelCalls).toEqual([
      expect.objectContaining({
        attempt: 1,
        outcome: "failed",
        error: { kind: "reader", message: readerFailed.message },
        reads: readerFailed.reads,
      }),
      expect.objectContaining({ attempt: 2, outcome: "ok", error: null, reads: [] }),
    ]);
    expect(usage).toHaveLength(1);
  });

  it("stays without the tool for a retry of an answer with problems", async () => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", err(readerFailed), ok([misplaced]), ok([]));
    const { modelCalls } = await findingsOf(model);
    expect(model.callsTo("findings").map((call) => call.options?.withoutReader)).toEqual([
      undefined,
      true,
      true,
    ]);
    expect(model.callsTo("findings")[2]?.options?.feedback).toHaveLength(1);
    expect(modelCalls.map((call) => [call.attempt, call.outcome])).toEqual([
      [1, "failed"],
      [2, "problems"],
      [3, "ok"],
    ]);
  });

  it("is run without the tool when only the retry's reading fails, told the same problems", async () => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", ok([misplaced]), err(readerFailed), ok([]));
    const { outcome } = await findingsOf(model);
    expect(outcome.ok).toBe(true);
    const [, retry, without] = model.callsTo("findings");
    expect(without && askedWith(without)).toEqual({
      ...(retry && askedWith(retry)),
      withoutReader: true,
    });
  });

  it("says on each call whether it had the tool, and how many files it could open", async () => {
    const readable = { ref: "g1", path: "harness/docs/rules.md", bytes: 9, lines: 1 };
    const withHarness: AnalysisInput = {
      ...input,
      harness: {
        files: [{ ...readable, linkedFrom: "CLAUDE.md", headings: [] }],
        contents: new Map([[readable.path, "# Rules\n"]]),
      },
    };
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", err(readerFailed));
    const { modelCalls } = await runFindings(model, withHarness, hunks, passDeps());
    expect(modelCalls.map(({ reader, readable }) => [reader, readable])).toEqual([
      ["on", 1],
      ["off", undefined],
    ]);
    const without = await findingsOf(new FakeAnalysisModel({ readsHarness: true }));
    expect(without.modelCalls[0]).not.toHaveProperty("reader");
  });

  it("fails with the second run's error, and isn't run a third time", async () => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", err(readerFailed), err({ kind: "overloaded", message: "Overloaded" }));
    const { outcome } = await findingsOf(model);
    expect(outcome).toEqual(err({ kind: "overloaded", message: "Overloaded" }));
    expect(model.callsTo("findings")).toHaveLength(2);
  });
});

describe("a guidance mark on a file left for a pass to read", () => {
  const file = (ref: string, path: string, given: "prompt" | "on-request") => ({
    ref,
    path,
    bytes: 100,
    linkedFrom: null,
    given,
  });
  const guidance: Guidance = {
    preferences: [],
    guidelines: [
      file("g1", "CLAUDE.md", "prompt"),
      file("g2", "docs/rules.md", "on-request"),
      file("g3", "docs/plan.md", "on-request"),
    ],
    checks: [],
  };
  const findingMarked = (ref: string) => ({
    title: `Marked ${ref}`,
    explanation: "",
    lines: { hunkId: route.id, side: "new" as const, startLine: 2, line: 2 },
    type: "logic" as const,
    severity: "major" as const,
    suggestion: null,
    guidance: { ref, effect: "raised" as const },
  });
  const marks = async (...reads: HarnessRead[][]) => {
    const model = new FakeAnalysisModel({ readsHarness: true });
    model.script("findings", ok(["g1", "g2", "g3"].map(findingMarked)));
    model.scriptReads("findings", ...reads);
    const deps = passDeps();
    const { outcome } = await runFindings(model, input, hunks, deps, guidance);
    if (!outcome.ok) throw new Error("the findings pass answered");
    return {
      refs: outcome.value.map((finding) => finding.guidance?.ref ?? null),
      dropped: deps.logger.entries.filter((entry) =>
        entry.message.startsWith("Dropped a guidance mark"),
      ),
    };
  };

  it("needs a read of it by the pass; a file in the prompt doesn't", async () => {
    const { refs, dropped } = await marks([read("harness/docs/rules.md")]);
    expect(refs).toEqual(["g1", "g2", null]);
    expect(dropped.map((entry) => entry.fields)).toEqual([
      { finding: 3, ref: "g3", effect: "raised" },
    ]);
  });

  it("isn't kept for a read that was refused, or of another place of that name", async () => {
    const { refs } = await marks([
      read("harness/docs/rules.md", "refused"),
      read("docs/plan.md"),
      read("harness"),
    ]);
    expect(refs).toEqual(["g1", null, null]);
  });
});

describe("a step whose two excerpts show the same lines", () => {
  const on = (one: Hunk, startLine: number, line: number) => ({
    hunkId: one.id,
    side: "new" as const,
    startLine,
    line,
  });
  const step = (...excerpts: ReturnType<typeof on>[]) => ({
    title: "Receipt",
    sentence: "A receipt",
    excerpts,
  });
  const overlapping = [
    step(on(route, 1, 2), on(route, 2, 3)),
    step(on(tests, 1, 4)),
    step(on(tests, 6, 10)),
  ];

  it("keeps its first excerpt, with no retry", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(overlapping));
    const { outcome, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      NO_FLOW,
      passDeps(),
    );
    expect(modelCalls.map((call) => call.problems)).toEqual([
      ["Step 1, “A receipt”, has two excerpts that show some of the same lines"],
    ]);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.map((kept) => kept.excerpts)).toEqual([
      [on(route, 1, 2)],
      [on(tests, 1, 4)],
      [on(tests, 6, 10)],
    ]);
  });

  it("takes steps in any order, and two places of one file", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "steps",
      ok([step(on(tests, 6, 10)), step(on(route, 1, 1), on(route, 3, 3)), step(on(tests, 1, 4))]),
    );
    const { outcome, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      NO_FLOW,
      passDeps(),
    );
    expect(modelCalls).toHaveLength(1);
    expect(outcome.ok && outcome.value.map((kept) => kept.id)).toEqual(["t1", "t2", "t3"]);
  });
});

describe("the steps pass's retry", () => {
  const on = (one: Hunk, startLine: number, line: number, hunkId?: string) => ({
    hunkId: hunkId ?? one.id,
    side: "new" as const,
    startLine,
    line,
  });
  const far = "h_zzzzzzzzzzzzzzzz";
  // Its last two steps on `hunkId` when there's one.
  const tour = (hunkId?: string) => [
    { title: "Receipt route", sentence: "A receipt route", excerpts: [on(route, 2, 2)] },
    { title: "Export route", sentence: "An export route", excerpts: [on(route, 3, 3, hunkId)] },
    {
      title: "Order 404",
      sentence: "Another user's order is a 404",
      excerpts: [on(tests, 1, 4, hunkId)],
    },
  ];
  const routePath = route.path;
  const testsPath = tests.path;
  const station = (files: string[]) => ({
    name: "Serve the receipt",
    when: null,
    keeps: false,
    files,
    gives: null,
    shapes: [],
  });
  const flowContext = { paths: new Set([routePath, testsPath]), linked: () => true };
  const steps = (model: FakeAnalysisModel) =>
    runSteps(model, input, { hunks, mechanical: new Set() }, flowContext, passDeps());

  it("is worth it when repairing would leave fewer than three steps", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(tour(far)), ok(tour()));
    const { outcome, modelCalls } = await steps(model);
    expect(model.callsTo("steps")[1]?.options?.feedback).toEqual([
      `Step 2's excerpt 1 rests on ${far}, which isn't a hunk of this pull request.`,
      `Step 3's excerpt 1 rests on ${far}, which isn't a hunk of this pull request.`,
    ]);
    expect(modelCalls).toHaveLength(2);
    expect(outcome.ok && outcome.value).toHaveLength(3);
  });

  it("is worth it when repairing would leave no flow", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(tour()), ok(tour()));
    model.scriptFlow(
      { source: null, stations: [station([routePath]), station(["src/elsewhere.ts"])], end: null },
      { source: null, stations: [station([routePath]), station([testsPath])], end: null },
    );
    const { flow, modelCalls } = await steps(model);
    expect(model.callsTo("steps")[1]?.options?.feedback).toEqual([
      "Station 2 of the flow lists src/elsewhere.ts, which isn't a changed file of this pull request. Use paths as the data gives them.",
      "Station 2 of the flow has no changed file of this pull request in files.",
    ]);
    expect(modelCalls).toHaveLength(2);
    expect(flow?.stations).toHaveLength(2);
  });

  // analytics_backend's run of 27 Nov: a browser's request to a Python route, and a table read
  // back, were neighbors nothing in the code joins, and the retry told so came back with two.
  it("never tells a retry of neighbors nothing joins, and keeps them", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(tour(far)), ok(tour()));
    const apart = {
      source: null,
      stations: [station([routePath]), station([testsPath])],
      end: null,
    };
    model.scriptFlow(apart, apart);
    const { flow, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      { ...flowContext, linked: () => false },
      passDeps(),
    );
    const unjoined =
      "Nothing the code shows joins station 1, “Serve the receipt”, to station 2, “Serve the receipt”: neither's files call, name or request the other's. Kept, with its arrow marked not checked";
    expect(model.callsTo("steps")[1]?.options?.feedback).toEqual([
      `Step 2's excerpt 1 rests on ${far}, which isn't a hunk of this pull request.`,
      `Step 3's excerpt 1 rests on ${far}, which isn't a hunk of this pull request.`,
    ]);
    expect(modelCalls.map((call) => call.problems)).toEqual([
      [
        `Step 2, “An export route”, has excerpt 1 on ${far}, a hunk this pull request doesn't have`,
        `Step 3, “Another user's order is a 404”, has excerpt 1 on ${far}, a hunk this pull request doesn't have`,
        unjoined,
      ],
      [unjoined],
    ]);
    expect(flow?.stations).toHaveLength(2);
  });

  it("isn't made for neighbors nothing joins alone", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(tour()));
    model.scriptFlow({
      source: null,
      stations: [station([routePath]), station([testsPath])],
      end: null,
    });
    const { modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      { ...flowContext, linked: () => false },
      passDeps(),
    );
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.outcome).toBe("problems");
  });

  it("isn't made for a flow repairing keeps", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(tour()));
    model.scriptFlow({
      source: null,
      stations: [station([routePath, "src/elsewhere.ts"]), station([testsPath])],
      end: null,
    });
    const { flow, modelCalls } = await steps(model);
    expect(modelCalls).toHaveLength(1);
    expect(flow?.stations.map((one) => one.files)).toEqual([[routePath], [testsPath]]);
  });
});

describe("an answer wrong in one place", () => {
  const deps = () => ({
    logger: new RecordingLogger(),
    clock: new FixedClock("2026-11-27T10:00:00Z"),
  });
  const on = (one: Hunk, startLine: number, line: number, hunkId: string = one.id) => ({
    hunkId,
    side: "new" as const,
    startLine,
    line,
  });
  // One character short of the test file's hunk.
  const nearTests = tests.id.slice(0, -1);
  const far = "h_zzzzzzzzzzzzzzzz";
  const fourSteps = (last: string) => [
    { title: "Receipt route", sentence: "A receipt route", excerpts: [on(route, 2, 2)] },
    { title: "Export route", sentence: "An export route", excerpts: [on(route, 3, 3)] },
    { title: "Order 404", sentence: "Another user's order is a 404", excerpts: [on(tests, 1, 4)] },
    {
      title: "Admin check",
      sentence: "Non-admins are said to be rejected",
      excerpts: [on(route, 3, 3), on(tests, 6, 10, last)],
    },
  ];

  // graal #15134's steps pass, 26 Nov: one hunk ID at steps[3].excerpts[1] that didn't match the
  // pattern threw the whole answer away and ran the pass again.
  it("reads a hunk ID that nearly names a hunk as that hunk, with no second call", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(fourSteps(nearTests)));
    const { outcome, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      NO_FLOW,
      deps(),
    );
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.outcome).toBe("problems");
    expect(modelCalls[0]?.problems).toEqual([
      `Step 4's excerpt 2 named ${nearTests}, a hunk this pull request doesn't have; read as ${tests.path}, lines 1–10, the one hunk it nearly names`,
    ]);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.at(-1)?.excerpts).toEqual([on(route, 3, 3), on(tests, 6, 10)]);
  });

  it("names a hunk ID that names none, and keeps every other step with no retry", async () => {
    const model = new FakeAnalysisModel();
    model.script("steps", ok(fourSteps(far)));
    const { outcome, modelCalls } = await runSteps(
      model,
      input,
      { hunks, mechanical: new Set() },
      NO_FLOW,
      deps(),
    );
    const problem = `Step 4, “Non-admins are said to be rejected”, has excerpt 2 on ${far}, a hunk this pull request doesn't have`;
    expect(modelCalls.map((call) => call.problems)).toEqual([[problem]]);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.map((step) => step.excerpts)).toEqual([
      [on(route, 2, 2)],
      [on(route, 3, 3)],
      [on(tests, 1, 4)],
      [on(route, 3, 3)],
    ]);
  });

  const finding = (hunkId: string, line = 2): FindingDraft => ({
    title: "Serves another user's receipt",
    explanation: "The query has no owner filter.",
    lines: { hunkId, side: "new", startLine: line, line },
    type: "logic",
    severity: "major",
    suggestion: null,
    guidance: null,
  });

  it("yields the good findings beside one on a malformed hunk, which the problem names", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "findings",
      ok([finding(route.id), finding("not-a-hunk"), finding(tests.id, 3)]),
      err({ kind: "invalid-output", message: "No answer" }),
    );
    const { outcome, modelCalls } = await findingsOf(model);
    expect(modelCalls[0]?.problems).toEqual([
      "Finding 2, “Serves another user's receipt”, is on not-a-hunk, a hunk this pull request doesn't have",
    ]);
    expect(modelCalls).toHaveLength(2);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.map((one) => [one.id, one.lines.hunkId])).toEqual([
      ["f1", route.id],
      ["f2", tests.id],
    ]);
  });

  it("mends a finding's near miss with no second call, but not one whose lines that hunk lacks", async () => {
    const model = new FakeAnalysisModel();
    model.script("findings", ok([finding(nearTests, 3)]));
    const mended = await findingsOf(model);
    expect(mended.modelCalls).toHaveLength(1);
    expect(mended.outcome.ok && mended.outcome.value[0]?.lines.hunkId).toBe(tests.id);

    const unfit = new FakeAnalysisModel();
    unfit.script("findings", ok([finding(nearTests, 40)]), ok([finding(nearTests, 40)]));
    const left = await findingsOf(unfit);
    expect(left.modelCalls).toHaveLength(2);
    expect(left.outcome.ok && left.outcome.value).toEqual([]);
  });

  it("mends a mismatch's near miss with no second call, and drops one that names nothing", async () => {
    const model = new FakeAnalysisModel();
    const mismatch = (...hunkIds: string[]) => ({
      ...smallFeatureIntent,
      mismatches: [{ kind: "unrequested" as const, description: "Exports customers", hunkIds }],
    });
    model.script("intent", ok(mismatch(nearTests)));
    const mended = await runIntent(model, input, required, deps());
    expect(mended.modelCalls).toHaveLength(1);
    expect(mended.outcome.ok && mended.outcome.value.mismatches[0]?.hunkIds).toEqual([tests.id]);

    const lost = new FakeAnalysisModel();
    lost.script("intent", ok(mismatch(route.id, far)), ok(mismatch(route.id, far)));
    const dropped = await runIntent(lost, input, required, deps());
    expect(dropped.modelCalls).toHaveLength(2);
    expect(dropped.outcome.ok && dropped.outcome.value.mismatches[0]?.hunkIds).toEqual([route.id]);
  });
});

describe("a retry's answer", () => {
  const far = "h_zzzzzzzzzzzzzzzz";
  const finding = (hunkId: string, title: string): FindingDraft => ({
    title,
    explanation: "The query has no owner filter.",
    lines: { hunkId, side: "new", startLine: 2, line: 2 },
    type: "logic",
    severity: "major",
    suggestion: null,
    guidance: null,
  });

  it("is asked for with the first answer, as the server mended it", async () => {
    const model = new FakeAnalysisModel();
    const near = tests.id.slice(0, -1);
    model.script(
      "findings",
      ok([finding(near, "Mended"), finding(far, "Wrong")]),
      ok([finding(tests.id, "Mended")]),
    );
    await findingsOf(model);
    expect(model.callsTo("findings")[1]?.options?.previous).toEqual({
      pass: "findings",
      findings: [finding(tests.id, "Mended"), finding(far, "Wrong")],
    });
  });

  it("is asked for without one when the first didn't parse", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "findings",
      err({ kind: "invalid-output", message: "Not JSON" }),
      ok([finding(route.id, "Kept")]),
    );
    await findingsOf(model);
    expect(model.callsTo("findings").map(askedWith)[1]).toEqual({ feedback: ["Not JSON"] });
  });

  it("is passed over for the first when it has more problems", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "findings",
      ok([finding(route.id, "Kept"), finding(far, "Wrong once")]),
      ok([finding(far, "Wrong"), finding(far, "Wrong again")]),
    );
    const { outcome, modelCalls } = await findingsOf(model);
    expect(modelCalls).toHaveLength(2);
    expect(outcome.ok && outcome.value.map((one) => one.title)).toEqual(["Kept"]);
  });

  it("is kept when it has as many problems as the first, or fewer", async () => {
    const model = new FakeAnalysisModel();
    model.script(
      "findings",
      ok([finding(route.id, "First"), finding(far, "Wrong")]),
      ok([finding(route.id, "Retry"), finding(far, "Wrong")]),
    );
    const { outcome } = await findingsOf(model);
    expect(outcome.ok && outcome.value.map((one) => one.title)).toEqual(["Retry"]);
  });
});
