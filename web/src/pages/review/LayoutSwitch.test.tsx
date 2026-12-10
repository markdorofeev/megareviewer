import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import css from "../../styles/globals.css?raw";
import { LayoutSwitch, type TourSwitch } from "./LayoutSwitch.tsx";

const draw = (tour: TourSwitch) => (
  <LayoutSwitch layout="map" overview={false} tour={tour} steps={3} onChange={() => {}} />
);
const tourButton = () => screen.getByRole("button", { name: "Tour" });

/** A motion token in milliseconds, from the first block of `css` that sets it after `from`. */
const token = (name: string, from = 0): number => {
  const found = new RegExp(`${name}:\\s*(\\d+)ms`).exec(css.slice(from));
  if (found?.[1] === undefined) throw new Error(`no ${name}`);
  return Number(found[1]);
};

describe("the Tour button", () => {
  it("has the AI's tint and the primary border ready, pressed and while it's written", () => {
    const highlighted = (element: HTMLElement) => {
      expect(element.className).toMatch(/\bbg-ai-soft\b/);
      expect(element.className).toMatch(/\bborder-primary\b/);
    };
    const { rerender } = render(draw("writing"));
    highlighted(tourButton());
    expect(tourButton().getAttribute("aria-disabled")).toBe("true");
    expect(tourButton().className).toContain("aria-disabled:opacity-100");
    rerender(draw("ready"));
    highlighted(tourButton());
    rerender(
      <LayoutSwitch layout="tour" overview={false} tour="ready" steps={3} onChange={() => {}} />,
    );
    expect(tourButton().getAttribute("aria-pressed")).toBe("true");
    highlighted(tourButton());
  });
});

describe("the tour's arrival", () => {
  it("plays on a page that saw the tour written, with its count", () => {
    const { rerender } = render(draw("writing"));
    expect(tourButton().hasAttribute("data-arrived")).toBe(false);
    rerender(draw("ready"));
    expect(tourButton().getAttribute("data-arrived")).toBe("true");
    expect(tourButton().querySelector("[data-slot=tour-icon]")).not.toBeNull();
    expect(tourButton().querySelector("[data-slot=tour-count]")?.textContent).toBe("3");
  });

  it("doesn't play on a page opened with the tour there", () => {
    render(draw("ready"));
    expect(tourButton().hasAttribute("data-arrived")).toBe(false);
  });

  it("ends under 5 seconds, and is nothing under reduced motion", () => {
    const ends = [
      token("--tour-arrive-icon"),
      token("--tour-arrive-at-count") + token("--tour-arrive-count"),
      token("--tour-arrive-at-sweep") + token("--tour-arrive-sweep"),
      token("--tour-arrive-at-ring") + token("--tour-arrive-ring"),
    ];
    expect(Math.max(...ends)).toBeLessThan(5000);
    const reduced = css.indexOf("@media (prefers-reduced-motion: reduce)");
    for (const name of [
      "--tour-arrive-icon",
      "--tour-arrive-at-count",
      "--tour-arrive-count",
      "--tour-arrive-at-sweep",
      "--tour-arrive-sweep",
      "--tour-arrive-at-ring",
      "--tour-arrive-ring",
      "--tour-open",
    ]) {
      expect(token(name, reduced), name).toBe(0);
    }
  });
});
