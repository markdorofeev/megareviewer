import { createContext, useCallback, useContext, useSyncExternalStore } from "react";

// Unified or side by side, kept per browser like the theme. Side by side needs the width of two
// columns of code, so a narrower window shows the diff unified whatever was chosen.

export type DiffView = "unified" | "split";

const KEY = "megareviewer:diffView";
export const NARROW_FOR_SPLIT = "(max-width: 1279px)";

export const parseDiffView = (stored: unknown): DiffView =>
  stored === "split" ? "split" : "unified";

/** What the diff shows: the choice, unless the window is too narrow for two columns. */
export const shownDiffView = (chosen: DiffView, narrow: boolean): DiffView =>
  narrow ? "unified" : chosen;

// Storage can be missing or throw, e.g. in a private window; then the choice holds until a reload.
let unsaved: DiffView | undefined;
const read = (): unknown => {
  try {
    const text = window.localStorage.getItem(KEY);
    return text === null ? unsaved : JSON.parse(text);
  } catch {
    return unsaved;
  }
};

const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const media = window.matchMedia(NARROW_FOR_SPLIT);
  media.addEventListener("change", listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", listener);
    window.removeEventListener("storage", listener);
  };
};

const snapshot = () => `${parseDiffView(read())} ${window.matchMedia(NARROW_FOR_SPLIT).matches}`;

/** The reviewer's choice, what the window lets the diff show, and a setter that keeps the choice. */
export const useDiffViewChoice = () => {
  const [chosen, narrow] = useSyncExternalStore(subscribe, snapshot).split(" ");
  const choice = parseDiffView(chosen);
  const setChoice = useCallback((next: DiffView) => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      unsaved = next;
    }
    for (const listener of listeners) listener();
  }, []);
  return { choice, shown: shownDiffView(choice, narrow === "true"), setChoice };
};

const DiffViewContext = createContext<DiffView>("unified");

/** The view of the code cards under it; unified where nothing provides one. */
export const DiffViewProvider = DiffViewContext.Provider;

export const useDiffView = (): DiffView => useContext(DiffViewContext);
