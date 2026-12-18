import { cn } from "../../lib/utils.ts";
import { Toggle } from "../../ui/toggle.tsx";
import type { ReviewView } from "./since.ts";

/**
 * All and Since your review, after the layouts' switch in the Code layout. Since your review
 * counts the hunks changed or new since the reviewer's last review. While the delta is read, its
 * place is kept, empty, so its arrival moves nothing else on the row (`count` null).
 */
export const SinceSwitch = ({
  view,
  count,
  onChange,
}: {
  readonly view: ReviewView;
  /** Null while the delta is read. */
  readonly count: number | null;
  readonly onChange: (view: ReviewView) => void;
}) => (
  <fieldset
    data-slot="since-switch"
    data-arrived={count !== null || undefined}
    // Kept in place while it's read: nothing in it can be reached.
    inert={count === null}
    className={cn(
      "flex shrink-0 items-center gap-0.5 rounded-md border border-input p-0.5",
      count === null && "invisible",
    )}
  >
    <legend className="sr-only">Changes shown</legend>
    {(["all", "since"] as const).map((value) => (
      <Toggle
        key={value}
        size="sm"
        className="h-6"
        pressed={view === value}
        onPressedChange={(pressed) => {
          if (pressed) onChange(value);
        }}
      >
        {value === "all" ? "All" : "Since your review"}
        {value === "since" && (
          // The space keeps the count a word of the button's name.
          <span className="tabular font-normal text-muted-foreground"> {count ?? 0}</span>
        )}
      </Toggle>
    ))}
  </fieldset>
);
