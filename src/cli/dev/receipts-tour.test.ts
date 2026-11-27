import { describe, expect, it } from "vitest";
import { FakeAnalysisModel, smallFeatureInput } from "../../application/testing/index.ts";
import { validateSteps } from "../../domain/review/index.ts";
import { receiptsTour, TourHold, withTour } from "./receipts-tour.ts";

const inputOf = (url: string) => ({
  ...smallFeatureInput,
  pullRequest: { ...smallFeatureInput.pullRequest, url },
});

describe("receipts-tour on the fake server", () => {
  const model = withTour(new FakeAnalysisModel(), receiptsTour.pullRequest.url);

  it("writes three steps the server's checks pass", async () => {
    const answer = await model.steps(inputOf(receiptsTour.pullRequest.url));
    if (!answer.ok) throw new Error("the fake model answers");
    const { steps, flow } = answer.value.value;
    expect(steps).toHaveLength(3);
    expect(flow?.stations.map((station) => station.files)).toEqual([
      ["src/routes/orders.ts"],
      ["src/services/receipts.ts"],
    ]);
    const hunks = new Map(
      smallFeatureInput.files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk])),
    );
    expect(validateSteps(steps, { hunks, mechanical: new Set() })).toEqual([]);
    expect(steps.every((step) => step.excerpts.every((one) => one.line - one.startLine >= 3))).toBe(
      true,
    );
  });

  it("writes none for any other pull request", async () => {
    const answer = await model.steps(inputOf(smallFeatureInput.pullRequest.url));
    expect(answer.ok && answer.value.value).toEqual({ steps: [], flow: null });
  });

  it("writes its tour only once let through while held, and every other pull request's at once", async () => {
    const hold = new TourHold();
    const held = withTour(new FakeAnalysisModel(), receiptsTour.pullRequest.url, hold);
    hold.hold();
    let answered = false;
    const tour = held.steps(inputOf(receiptsTour.pullRequest.url)).then((answer) => {
      answered = true;
      return answer;
    });
    const other = await held.steps(inputOf(smallFeatureInput.pullRequest.url));
    expect(other.ok).toBe(true);
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve));
    expect(answered).toBe(false);

    hold.let();
    const answer = await tour;
    expect(answer.ok && answer.value.value.steps).toHaveLength(3);
    // Let through, the next run isn't held.
    expect((await held.steps(inputOf(receiptsTour.pullRequest.url))).ok).toBe(true);
  });
});
