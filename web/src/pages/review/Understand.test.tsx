import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type PointState, pointsOf } from "../../../../src/domain/review/index.ts";
import { tourAnalysisView } from "../../../dev/fixtures/index.ts";
import { type TourView, tourOf } from "./tour.ts";
import { Understand } from "./Understand.tsx";

const analysis = tourAnalysisView.analysis;
const fixtureTour = tourOf(analysis, pointsOf(analysis));

const draw = (changes: Partial<TourView> = {}, stateOf: () => PointState = () => "open") => {
  if (fixtureTour === null) throw new Error("no tour");
  render(
    <Understand
      tour={{ ...fixtureTour, ...changes }}
      stateOf={stateOf}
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

describe("a step's chips", () => {
  const unnamed = {
    ...analysis,
    findings: analysis.findings.map((finding) => ({ ...finding, mismatch: null })),
  };
  const points = pointsOf(unnamed);

  it("say what a mismatch no finding names is, and Finding on a finding", () => {
    const steps = draw({ ...tourOf(unnamed, points) });
    const chipOf = (id: string) => {
      const point = points.find((one) => one.id === id);
      if (point === undefined) throw new Error(`no ${id}`);
      const text = point.title.replaceAll("`", "");
      return steps.getAllByRole("button").find((button) => button.textContent?.includes(text));
    };
    expect(chipOf("m1")?.textContent).toMatch(/^Contradicts what was asked/);
    expect(chipOf("f1")?.textContent).toMatch(/^■Finding/);
    expect(chipOf("f1")?.className).toContain("text-finding");
  });
});

describe("the steps' sentences", () => {
  it("mark each step's findings by severity, leaving dismissed ones out", () => {
    draw();
    const links = within(screen.getByRole("navigation", { name: "Steps" })).getAllByRole("link");
    expect(links[0]?.textContent).toContain("1 blocking finding");
    expect(links[3]?.textContent).not.toContain("finding");
    cleanup();
    draw({}, () => "dismissed");
    const dismissed = within(screen.getByRole("navigation", { name: "Steps" }));
    expect(dismissed.getAllByRole("link")[0]?.textContent).not.toContain("finding");
  });
});
