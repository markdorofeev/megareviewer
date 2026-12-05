import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** A switch a page puts in the Feature flags menu under its choice, such as the review page's tour. */
export interface PageToggle {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

/** One of a few values, as the menu's radio items under a label. */
export interface PageChoice {
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * What a page puts in the header's Feature flags menu: its switches, such as the review page's
 * tour, then its choices. The page owns the values; the menu shows them and reports the reviewer's
 * pick.
 */
export interface PageFlags {
  readonly toggles?: readonly PageToggle[];
  /** The choices after the switches, such as the form a preview takes. They keep the menu open. */
  readonly choices?: readonly PageChoice[];
}

// Two contexts, so a page setting its choice doesn't re-render from its own update.
const ChoiceContext = createContext<PageFlags | null>(null);
const SetterContext = createContext<(flags: PageFlags | null) => void>(() => {});

export const PageFlagsProvider = ({ children }: { readonly children: ReactNode }) => {
  const [flags, setFlags] = useState<PageFlags | null>(null);
  return (
    <SetterContext.Provider value={setFlags}>
      <ChoiceContext.Provider value={flags}>{children}</ChoiceContext.Provider>
    </SetterContext.Provider>
  );
};

/** The current page's choice, for the Feature flags menu. */
export const useShownPageFlags = (): PageFlags | null => useContext(ChoiceContext);

/** Puts the page's choice in the Feature flags menu while the page is mounted. */
export const usePageFlags = (flags: PageFlags): void => {
  const set = useContext(SetterContext);
  const onToggles = useRef((flags.toggles ?? []).map((toggle) => toggle.onChange));
  onToggles.current = (flags.toggles ?? []).map((toggle) => toggle.onChange);
  const onChoices = useRef((flags.choices ?? []).map((choice) => choice.onChange));
  onChoices.current = (flags.choices ?? []).map((choice) => choice.onChange);
  // Strings, so the menu changes only when a label, a state, an option or a pick does.
  const labels = (flags.toggles ?? []).map((toggle) => toggle.label).join("\n");
  const checks = (flags.toggles ?? []).map((toggle) => (toggle.checked ? "1" : "0")).join("");
  const picks = JSON.stringify(
    (flags.choices ?? []).map(({ label, options, value }) => ({ label, options, value })),
  );
  const shown = useMemo((): PageFlags => {
    const toggles = (labels === "" ? [] : labels.split("\n")).map((label, at) => ({
      label,
      checked: checks[at] === "1",
      onChange: (next: boolean) => onToggles.current[at]?.(next),
    }));
    const picked: readonly Omit<PageChoice, "onChange">[] = JSON.parse(picks);
    const choices = picked.map((choice, at) => ({
      ...choice,
      onChange: (next: string) => onChoices.current[at]?.(next),
    }));
    return {
      ...(toggles.length === 0 ? {} : { toggles }),
      ...(choices.length === 0 ? {} : { choices }),
    };
  }, [labels, checks, picks]);
  useEffect(() => set(shown), [set, shown]);
  useEffect(() => () => set(null), [set]);
};
