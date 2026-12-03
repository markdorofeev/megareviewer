import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Testing Library cleans up by itself only when Vitest's globals are on.
afterEach(cleanup);

// jsdom has no matchMedia; the theme and narrow layouts ask it. Nothing matches: a light, wide page.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}

// jsdom lays nothing out. ProseMirror measures the caret to scroll it into view and to read where
// a key moves it: an empty rectangle everywhere, as for an element that isn't shown.
const noRect = (): DOMRect => new DOMRect(0, 0, 0, 0);
const noRects = (): DOMRectList => {
  const list: DOMRect[] = [];
  return Object.assign(list, { item: (index: number) => list[index] ?? null });
};
if (typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = noRect;
  Range.prototype.getClientRects = noRects;
}
if (typeof document.elementFromPoint !== "function") document.elementFromPoint = () => null;
