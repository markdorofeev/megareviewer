import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { pointsOf } from "../../../../src/domain/review/index.ts";
import { tourAnalysisView } from "../../../dev/fixtures/index.ts";
import { fileOverview } from "./overview.ts";
import { type TourView, tourOf } from "./tour.ts";
import { Understand } from "./Understand.tsx";

const analysis = tourAnalysisView.analysis;
const fixtureTour = tourOf(analysis, fileOverview(analysis), pointsOf(analysis));

const draw = (changes: Partial<TourView> = {}) => {
  if (fixtureTour === null) throw new Error("no tour");
  render(
    <Understand
      tour={{ ...fixtureTour, ...changes }}
      stateOf={() => "open"}
      renderExcerpt={() => null}
      onOpenPoint={() => {}}
      onOpenInCode={() => {}}
    />,
  );
  return within(screen.getByRole("region", { name: "Tour steps" }));
};

describe("the findings outside the steps", () => {
  it("are a section of their own, headed at the steps' level", () => {
    const steps = draw({ outside: pointsOf(analysis).slice(0, 1) });
    const end = within(steps.getByRole("region", { name: "After the tour" }));
    expect(end.getAllByRole("heading", { level: 2 }).map((one) => one.textContent)).toEqual([
      "Findings outside the steps",
    ]);
  });

  it("aren't drawn when every finding is on a step", () => {
    const steps = draw({ outside: [] });
    expect(steps.queryByRole("region", { name: "After the tour" })).toBeNull();
  });
});
