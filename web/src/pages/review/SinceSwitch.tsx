import { Toggle } from "../../ui/toggle.tsx";
import type { ReviewView } from "./since.ts";
import { THUMB_OPTION, ThumbTrack } from "./ThumbTrack.tsx";

/** What the count says to a screen reader: "1 change". */
const changes = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;

/**
 * All and Since your review, after the layouts' switch in the Code layout, on the same track.
 * Since your review counts the hunks changed or new since the reviewer's last review, in a pill
 * that's there in both states. While the delta is read, its place is kept, empty and out of reach,
 * so its arrival moves nothing else on the row (`count` null).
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
  <ThumbTrack
    legend="Changes shown"
    slot="since-switch"
    data-arrived={count !== null || undefined}
    // Kept in place while it's read: nothing in it can be reached.
    inert={count === null}
    className={count === null ? "invisible" : undefined}
  >
    {(["all", "since"] as const).map((value) => (
      <Toggle
        key={value}
        size="sm"
        className={THUMB_OPTION}
        pressed={view === value}
        {...(value === "since"
          ? { "aria-label": `Since your review, ${changes(count ?? 0)}` }
          : {})}
        onPressedChange={(pressed) => {
          if (pressed) onChange(value);
        }}
      >
        {value === "all" ? "All" : "Since your review"}
        {value === "since" && (
          <span
            aria-hidden="true"
            data-slot="since-count"
            className="tabular inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-foreground px-1 text-caption font-semibold text-background"
          >
            {count ?? 0}
          </span>
        )}
      </Toggle>
    ))}
  </ThumbTrack>
);
