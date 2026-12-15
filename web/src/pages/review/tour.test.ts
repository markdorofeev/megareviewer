import { describe, expect, it } from "vitest";
import type { HunkId } from "../../../../src/domain/diff/index.ts";
import {
  type Analysis,
  type PointLines,
  pointsOf,
  type Step,
  StepId,
} from "../../../../src/domain/review/index.ts";
import { fixtureHunks, tourAnalysisView } from "../../../dev/fixtures/index.ts";
import { noTourOf, rowsOf, tourOf } from "./tour.ts";

const analysis = tourAnalysisView.analysis;
const points = pointsOf(analysis);

const view = (changes: Partial<Analysis> = {}) => {
  const tour = tourOf({ ...analysis, ...changes }, points);
  if (tour === null) throw new Error("no tour");
  return tour;
};

const step = (n: number, ...excerpts: PointLines[]): Step => ({
  id: StepId.parse(`t${n}`),
  title: `Title ${n}`,
  sentence: `Step ${n}`,
  excerpts,
});

describe("tourOf", () => {
  it("shows a step on removed lines", () => {
    const tour = view({
      steps: [
        step(1, { hunkId: fixtureHunks.retryAndCache, side: "new", startLine: 29, line: 45 }),
        step(2, { hunkId: fixtureHunks.retryAndCache, side: "new", startLine: 41, line: 50 }),
        step(3, { hunkId: fixtureHunks.formatMoneyRemoved, side: "old", startLine: 21, line: 24 }),
      ],
    });
    expect(tour.steps[2]?.excerpts).toHaveLength(1);
  });

  it("numbers the steps in the order the model wrote them, a step in two places once", () => {
    const tour = view({
      steps: [
        step(1, { hunkId: fixtureHunks.retryAndCache, side: "new", startLine: 41, line: 50 }),
        step(
          2,
          { hunkId: fixtureHunks.receiptRoute, side: "new", startLine: 14, line: 17 },
          { hunkId: fixtureHunks.retryAndCache, side: "new", startLine: 29, line: 39 },
        ),
        step(3, { hunkId: fixtureHunks.receiptRoute, side: "new", startLine: 18, line: 21 }),
      ],
    });
    expect(tour.steps.map((one) => [one.number, one.sentence, one.excerpts.length])).toEqual([
      [1, "Step 1", 1],
      [2, "Step 2", 2],
      [3, "Step 3", 1],
    ]);
  });

  it("lists a step written before titles by its sentence", () => {
    const [first, ...rest] = analysis.steps ?? [];
    if (first === undefined) throw new Error("no steps");
    const tour = view({ steps: [{ ...first, title: null }, ...rest] });
    expect(tour.steps.map((one) => one.title)).toEqual([
      first.sentence,
      ...rest.map((one) => one.title),
    ]);
  });

  it("chips the points on a step's lines", () => {
    const [route, cache, retry] = view().steps;
    expect(route?.points.map((point) => point.id)).toEqual(["f1"]);
    expect(cache?.points.map((point) => point.id)).toEqual(["f2"]);
    expect(retry?.points.map((point) => point.id)).toEqual(["f3"]);
  });

  it("lists the findings outside the steps", () => {
    const tour = view({ steps: (analysis.steps ?? []).slice(1) });
    expect(tour.outside.map((point) => point.id)).toEqual(["f1"]);
  });

  describe("in a hunk several steps show", () => {
    const { retryAndCache, dependency } = fixtureHunks;
    const inHunk = (startLine: number, line: number): PointLines => ({
      hunkId: retryAndCache,
      side: "new",
      startLine,
      line,
    });
    const steps = [
      step(1, { hunkId: fixtureHunks.receiptRoute, side: "new", startLine: 14, line: 17 }),
      step(2, inHunk(29, 39)),
      step(3, inHunk(35, 45)),
      step(4, inHunk(41, 50)),
    ];
    const chips = (changes: Partial<Analysis>) => {
      const shown = { ...analysis, steps, ...changes };
      const tour = tourOf(shown, pointsOf(shown));
      return {
        steps: tour?.steps.map((one) => one.points.map((point) => point.id)),
        outside: tour?.outside.map((point) => point.id),
      };
    };
    const mismatchOn = (hunkId: HunkId): Partial<Analysis> => ({
      findings: [],
      intent: analysis.intent && {
        ...analysis.intent,
        mismatches: [{ kind: "contradicts", description: "Retries once.", hunkIds: [hunkId] }],
      },
    });

    it("chips a mismatch on the first of them only", () => {
      expect(chips(mismatchOn(retryAndCache))).toEqual({
        steps: [[], ["m1"], [], []],
        outside: [],
      });
    });

    it("lists a mismatch no step touches after them", () => {
      expect(chips(mismatchOn(dependency))).toEqual({ steps: [[], [], [], []], outside: ["m1"] });
    });

    it("chips a finding on every step that shows its lines", () => {
      const [first] = analysis.findings;
      if (first === undefined) throw new Error("no finding");
      const finding = { ...first, mismatch: null, lines: inHunk(36, 38) };
      expect(chips({ findings: [finding], intent: null }).steps).toEqual([[], ["f1"], ["f1"], []]);
    });
  });

  it("is no tour under three steps", () => {
    expect(tourOf({ ...analysis, steps: analysis.steps?.slice(0, 2) ?? [] }, points)).toBeNull();
    expect(tourOf({ ...analysis, steps: null }, points)).toBeNull();
  });
});

describe("rowsOf", () => {
  it("takes the rows from the first line to the last, the other side's between them too", () => {
    const hunk = analysis.files
      .flatMap((file) => file.hunks)
      .find((one) => one.id === fixtureHunks.receiptFormatting);
    if (hunk === undefined) throw new Error("no hunk");
    expect(rowsOf(hunk, { side: "new", startLine: 3, line: 13 })).toEqual({ start: 2, end: 15 });
    expect(rowsOf(hunk, { side: "new", startLine: 90, line: 99 })).toBeNull();
  });
});

describe("noTourOf", () => {
  const ran = analysis;
  it("says why there's no tour", () => {
    const skipped = { ...ran.stages, steps: "skipped" as const };
    expect(noTourOf({ ...ran, stages: skipped, usage: [] })).toEqual({
      kind: "without-tour",
    });
    const none = {
      ...ran,
      stages: {
        ...skipped,
        intent: "skipped" as const,
        findings: "skipped" as const,
      },
      usage: [],
    };
    expect(noTourOf(none)).toEqual({ kind: "no-review" });
    expect(noTourOf({ ...ran, stages: { ...ran.stages, steps: "running" } })).toEqual({
      kind: "writing",
    });
    expect(noTourOf({ ...ran, steps: [] })).toEqual({ kind: "too-small" });
    expect(
      noTourOf({
        ...ran,
        stages: { ...ran.stages, steps: "failed" },
        stepsError: { stage: "steps", code: "model-error", message: "Overloaded" },
      }),
    ).toEqual({ kind: "failed", message: "Overloaded" });
    expect(noTourOf(ran)).toBeNull();
  });
});
