import { describe, expect, it } from "vitest";
import { type Hunk, HunkId } from "../../domain/diff/index.ts";
import type { DataFlow, DraftLines } from "../../domain/review/index.ts";
import type { AnalysisInput, AnalysisInputFile, FindingDraft, TourDraft } from "../ports/index.ts";
import { smallFeatureInput } from "../testing/index.ts";
import {
  describeFindingProblem,
  describeFlowProblem,
  describeReadAs,
  describeRefTakenOut,
  describeStepProblem,
  describeUnknownInMismatch,
  hunkPlace,
  hunkPlaces,
} from "./call-problems.ts";

const ROUTE = HunkId.parse("h_1111111111111111");
const GONE = HunkId.parse("h_2222222222222222");
const MOVED = HunkId.parse("h_3333333333333333");

const hunk = (id: HunkId, path: string, more: Partial<Hunk> = {}): Hunk => ({
  id,
  path,
  oldStart: 8,
  oldLines: 3,
  newStart: 10,
  newLines: 15,
  sectionHeading: null,
  lines: [],
  ...more,
});

const route = hunk(ROUTE, "src/routes/orders.ts");
const lockfile: AnalysisInputFile = {
  path: "package-lock.json",
  oldPath: null,
  status: "modified",
  language: null,
  mechanical: false,
  hunks: [],
  mechanicalHunks: [],
  headContent: null,
};
const gone = hunk(GONE, "src/legacy.ts", { oldStart: 1, oldLines: 1, newStart: 0, newLines: 0 });
const hunks = new Map([
  [ROUTE, route],
  [GONE, gone],
]);

const lines = (startLine: number, line: number, side: DraftLines["side"] = "new"): DraftLines => ({
  hunkId: ROUTE,
  side,
  startLine,
  line,
});

const finding = (title: string, at: DraftLines = lines(12, 12)): FindingDraft => ({
  title,
  explanation: "",
  lines: at,
  type: "logic",
  severity: "major",
  suggestion: null,
  guidance: null,
});

describe("where a hunk is", () => {
  it("is its file and its lines after the change, or before it when it has none after", () => {
    expect(hunkPlace(route)).toBe("src/routes/orders.ts, lines 10–24");
    expect(hunkPlace(gone)).toBe("src/legacy.ts, line 1 before the change");
    expect(hunkPlace({ ...gone, oldLines: 0 })).toBe("src/legacy.ts, no lines before the change");
  });

  it("is its file alone for a hunk the model saw only as counts", () => {
    const proof = {
      path: "package-lock.json",
      hunkId: MOVED,
      kind: "generated" as const,
      detail: "lockfile",
    };
    const input: AnalysisInput = {
      ...smallFeatureInput,
      files: [
        { ...lockfile, hunks: [route] },
        { ...lockfile, mechanicalHunks: [{ hunkId: MOVED, proof, additions: 1, deletions: 1 }] },
      ],
    };
    expect([...hunkPlaces(input)]).toEqual([
      [ROUTE, "src/routes/orders.ts, lines 10–24"],
      [MOVED, "package-lock.json"],
    ]);
  });
});

describe("a finding's problem", () => {
  const say = (draft: FindingDraft, problem: Parameters<typeof describeFindingProblem>[0]) =>
    describeFindingProblem(problem, [draft], hunks);

  it("names its lines and the hunk's, on either side", () => {
    expect(
      say(finding("Skips the owner check", lines(40, 45)), {
        kind: "lines-outside",
        index: 0,
        hunkId: ROUTE,
      }),
    ).toBe(
      "Finding 1, “Skips the owner check”, is on lines 40–45 of src/routes/orders.ts, outside its hunk, which shows lines 10–24",
    );
    expect(
      say(finding("Drops the old check", lines(2, 2, "old")), {
        kind: "lines-outside",
        index: 0,
        hunkId: ROUTE,
      }),
    ).toBe(
      "Finding 1, “Drops the old check”, is on line 2 of src/routes/orders.ts before the change, outside its hunk, which shows lines 8–10",
    );
    const onGone = finding("Kept", { ...lines(3, 3), hunkId: GONE });
    expect(say(onGone, { kind: "lines-outside", index: 0, hunkId: GONE })).toBe(
      "Finding 1, “Kept”, is on line 3 of src/legacy.ts, where its hunk shows no lines",
    );
  });

  it("says where one with a blank title is, and what a suggestion can't replace", () => {
    expect(say(finding(" "), { kind: "blank", index: 0, field: "title" })).toBe(
      "Finding 1, on src/routes/orders.ts, has a blank title",
    );
    expect(
      say(finding("", { ...lines(1, 1), hunkId: "nowhere" }), {
        kind: "blank",
        index: 0,
        field: "title",
      }),
    ).toBe("Finding 1 has a blank title");
    expect(say(finding("Use a constant"), { kind: "suggestion-old-side", index: 0 })).toBe(
      "Finding 1, “Use a constant”, suggests code in place of lines from before the change; a suggestion can replace only lines of the new version",
    );
  });

  it("falls back on the problem alone when its finding is gone", () => {
    expect(
      describeFindingProblem({ kind: "lines-outside", index: 3, hunkId: ROUTE }, [], hunks),
    ).toBe("Finding 4 is on lines its hunk doesn't show");
  });
});

describe("a step's problem", () => {
  const tour: TourDraft = {
    steps: [{ title: "Orders", sentence: "Orders are served", excerpts: [lines(30, 31)] }],
    flow: null,
  };
  const say = (problem: Parameters<typeof describeStepProblem>[0]) =>
    describeStepProblem(problem, tour, hunks);

  it("names the step by its sentence, and the hunk by its file and lines", () => {
    expect([
      say({ kind: "lines-outside", step: 0, excerpt: 0, hunkId: ROUTE }),
      say({ kind: "lines-outside", step: 0, excerpt: 1, hunkId: ROUTE }),
      say({ kind: "mechanical", step: 0, excerpt: 0, hunkId: ROUTE }),
      say({ kind: "mechanical", step: 0, excerpt: 0, hunkId: "h_x" }),
      say({ kind: "too-many", step: 0 }),
      say({ kind: "blank", step: 1 }),
      say({ kind: "excerpts", step: 0, count: 0 }),
      say({ kind: "excerpts", step: 0, count: 3 }),
    ]).toEqual([
      "Step 1, “Orders are served”, has excerpt 1 on lines 30–31 of src/routes/orders.ts, outside its hunk, which shows lines 10–24",
      "Step 1, “Orders are served”, has excerpt 2 on lines its hunk doesn't show",
      "Step 1, “Orders are served”, has excerpt 1 on src/routes/orders.ts, lines 10–24, a change megareviewer proved mechanical, which the model saw only as counts",
      "Step 1, “Orders are served”, has excerpt 1 on h_x, a change megareviewer proved mechanical, which the model saw only as counts",
      "Step 1, “Orders are served”, is past the 7 steps a tour can have",
      "Step 2 has a blank sentence",
      "Step 1, “Orders are served”, shows no lines",
      "Step 1, “Orders are served”, has 3 excerpts, and a step has one or two",
    ]);
  });
});

describe("a station's problem", () => {
  const station = (name: string) => ({
    name,
    when: null,
    keeps: false,
    files: [],
    gives: null,
    shapes: [],
  });
  const flow: DataFlow = { source: null, stations: [station("Route"), station("")], end: null };

  it("names the station by its name, or its number when it has none", () => {
    expect([
      describeFlowProblem({ kind: "repeated-file", station: 0, path: "src/a.ts" }, flow),
      describeFlowProblem({ kind: "unnamed", station: 1 }, flow),
      describeFlowProblem({ kind: "no-files", station: 0 }, flow),
      describeFlowProblem({ kind: "too-many", station: 0 }, null),
      describeFlowProblem({ kind: "unlinked", station: 1, next: 0 }, flow),
    ]).toEqual([
      "Station 1 of the flow, “Route”, lists src/a.ts, which an earlier station or its own list already has",
      "Station 2 of the flow has no name",
      "Station 1 of the flow, “Route”, lists none of the files this pull request changes",
      "Station 1 of the flow is past the 7 stations a flow can have",
      "Nothing the code shows joins station 2 to station 1, “Route”: neither's files call, name or request the other's. Kept, with its arrow marked not checked",
    ]);
  });
});

describe("what was mended", () => {
  it("names the hunk a near miss was read as, or its ID when it has no place", () => {
    const places = new Map([[ROUTE, "src/routes/orders.ts, lines 10–24"]]);
    expect(describeReadAs("Finding 1", { from: "h_111111111111111", to: ROUTE }, places)).toBe(
      "Finding 1 named h_111111111111111, a hunk this pull request doesn't have; read as src/routes/orders.ts, lines 10–24, the one hunk it nearly names",
    );
    expect(describeReadAs("Finding 1", { from: "h_2", to: GONE }, places)).toContain(
      `read as ${GONE},`,
    );
  });

  it("names a mismatch by its words, and a ref by what it stood for", () => {
    const intent = {
      stated: null,
      inferred: { summary: "", behaviorChanges: [] },
      mismatches: [{ kind: "missing" as const, description: "", hunkIds: [] }],
    };
    expect(describeUnknownInMismatch(intent, 0, "h_9")).toBe(
      "Mismatch 1 names h_9, a hunk this pull request doesn't have",
    );
    expect(describeRefTakenOut("g2", "docs/rules.md")).toBe(
      "The answer's text named docs/rules.md by its ref, g2: replaced with the path",
    );
  });
});
