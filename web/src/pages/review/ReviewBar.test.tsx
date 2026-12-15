import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewBar } from "./ReviewBar.tsx";

/** The observers the page made, to give them what the browser would. */
const observers: FakeObserver[] = [];

class FakeObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "";
  readonly scrollMargin = "";
  readonly thresholds = [1];
  readonly targets: Element[] = [];
  readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

/** The bar as the browser saw it: wholly in the window at `top`, or cut by its top edge at 0. */
const seen = (target: Element, at: "stuck" | number): IntersectionObserverEntry => {
  const top = at === "stuck" ? 0 : at;
  const box = new DOMRect(0, top, 1280, 52);
  return {
    target,
    time: 0,
    rootBounds: new DOMRect(0, 1, 1280, 719),
    boundingClientRect: box,
    intersectionRect: box,
    intersectionRatio: at === "stuck" ? 51 / 52 : 1,
    isIntersecting: true,
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  observers.length = 0;
});

describe("the bar's stuck state", () => {
  it("follows where the bar ended up when it left the top and came back before the page was told", () => {
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const { container } = render(
      <ReviewBar title="Add receipts" claude={null} tools={null} publish={null} hairline={null} />,
    );
    const [observer] = observers;
    const bar = observer?.targets[0];
    if (observer === undefined || bar === undefined) throw new Error("the bar isn't observed");
    const slot = () => container.querySelector("[data-slot=review-bar]");

    act(() => observer.callback([seen(bar, "stuck")], observer));
    expect(slot()?.getAttribute("data-stuck")).toBe("true");
    act(() => observer.callback([seen(bar, 216), seen(bar, "stuck")], observer));
    expect(slot()?.getAttribute("data-stuck")).toBe("true");
    expect(container.querySelector("[data-slot=bar-title]")?.textContent).toBe("Add receipts");
  });
});
