import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDiffView, shownDiffView, useDiffViewChoice } from "./diff-view.ts";

const stubNarrow = (matches: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("diff view", () => {
  it("is unified unless split was chosen", () => {
    expect(parseDiffView("split")).toBe("split");
    expect(parseDiffView("side")).toBe("unified");
    expect(parseDiffView(undefined)).toBe("unified");
  });

  it("shows a window too narrow for two columns unified", () => {
    expect(shownDiffView("split", false)).toBe("split");
    expect(shownDiffView("split", true)).toBe("unified");
    expect(shownDiffView("unified", false)).toBe("unified");
  });

  it("keeps the choice per browser", () => {
    stubNarrow(false);
    const { result } = renderHook(() => useDiffViewChoice());
    expect(result.current.shown).toBe("unified");
    act(() => result.current.setChoice("split"));
    expect(result.current).toMatchObject({ choice: "split", shown: "split" });
    expect(window.localStorage.getItem("megareviewer:diffView")).toBe('"split"');
  });

  it("keeps the choice in a narrow window but shows unified", () => {
    stubNarrow(true);
    window.localStorage.setItem("megareviewer:diffView", '"split"');
    const { result } = renderHook(() => useDiffViewChoice());
    expect(result.current).toMatchObject({ choice: "split", shown: "unified" });
  });
});
