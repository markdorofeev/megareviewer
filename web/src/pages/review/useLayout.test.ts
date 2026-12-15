import { afterEach, describe, expect, it, vi } from "vitest";
import { cameFrom, layoutOfSearch, layoutUrl, watchUntouched } from "./useLayout.ts";

describe("layoutOfSearch", () => {
  it("reads the layout a review's address names, and nothing else", () => {
    expect(layoutOfSearch("?view=code")).toBe("map");
    expect(layoutOfSearch("?view=overview")).toBe("overview");
    expect(layoutOfSearch("?view=tour")).toBe("tour");
    expect(layoutOfSearch("?view=map")).toBeUndefined();
    expect(layoutOfSearch("")).toBeUndefined();
  });
});

describe("layoutUrl", () => {
  it("names the layout and keeps the rest of the query", () => {
    expect(layoutUrl({ pathname: "/review/a_1", search: "" }, "overview")).toBe(
      "/review/a_1?view=overview",
    );
    expect(layoutUrl({ pathname: "/review/a_1", search: "?view=overview&x=1" }, "map")).toBe(
      "/review/a_1?view=code&x=1",
    );
  });
});

describe("cameFrom", () => {
  it("reads where an entry came from, whatever else it holds", () => {
    expect(cameFrom({ from: "overview", scrollY: 40 })).toEqual({ from: "overview" });
    expect(cameFrom({ from: "tour" })).toEqual({ from: "tour" });
    expect(cameFrom({ from: "code", at: "group:src/routes" })).toEqual({
      from: "code",
      at: "group:src/routes",
    });
    expect(cameFrom({ from: "code", at: null })).toEqual({ from: "code", at: null });
    expect(cameFrom({ from: "code", step: 3 })).toEqual({ from: "code", step: 3 });
  });

  it("is null for an entry the review didn't push", () => {
    expect(cameFrom(null)).toBeNull();
    expect(cameFrom({ scrollY: 40 })).toBeNull();
    expect(cameFrom({ from: "elsewhere" })).toBeNull();
  });
});

describe("watchUntouched", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("doesn't take the page moving the window under what's at its top for the reader's scroll", () => {
    // The bar, sticky at the window's top, then the line being read.
    document.body.innerHTML =
      '<div data-slot="bar" style="position: sticky"><span>bar</span></div><p>line</p>';
    const bar = document.querySelector("span");
    const line = document.querySelector("p");
    if (bar === null || line === null) throw new Error("no page");
    let y = 400;
    let lineAt = 60;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ y: 0, height: 52 }));
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() =>
      DOMRect.fromRect({ y: lineAt, height: 20 }),
    );
    document.elementFromPoint = (_x, at) => (at < 52 ? bar : line);
    const page = watchUntouched();

    // Cards landed above the line, and the window moved with them.
    y = 436;
    expect(page.untouched()).toBe(true);
    // A scrollbar dragged, which no event says.
    y = 500;
    lineAt = -4;
    expect(page.untouched()).toBe(false);
    page.stop();
    Reflect.deleteProperty(document, "elementFromPoint");
    document.body.innerHTML = "";
  });

  it("counts a press, a key, a wheel or a touch, and not the pointer moving", () => {
    for (const touch of ["pointerdown", "keydown", "wheel", "touchstart"]) {
      const page = watchUntouched();
      window.dispatchEvent(new Event("pointermove"));
      expect(page.untouched()).toBe(true);
      window.dispatchEvent(new Event(touch));
      expect(page.untouched(), touch).toBe(false);
      page.stop();
    }
  });
});
