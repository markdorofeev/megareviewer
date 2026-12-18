import { CodeXmlIcon, Loader2Icon, type LucideIcon, NetworkIcon, RouteIcon } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { Toggle } from "../../ui/toggle.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import type { Layout } from "./model.ts";
import { THUMB_OPTION, ThumbTrack } from "./ThumbTrack.tsx";

/**
 * Where the tour is: there to switch to, still being written, from the run's start, or nothing,
 * when no run asked for one or it couldn't be written.
 */
export type TourSwitch = "ready" | "writing" | null;

/**
 * The AI's tint with the primary as its border, pressed or not and while the tour is written: a
 * pressed Tour is told by the toggle's ring.
 */
const AI_TINT =
  "border border-primary bg-ai-soft text-primary hover:bg-ai-soft-hover hover:text-primary aria-pressed:bg-ai-soft aria-pressed:text-primary";

/**
 * The code, the overview while it's on, or the tour once there's one, at the start of the bar so
 * it's in reach wherever the reader is. Its words go below 1536px, where the bar needs the room,
 * and stay its accessible names. While the tour is written its button is in place, disabled, so
 * the switch doesn't grow and move the pager when it arrives. Tour is in the AI's tint, since
 * Claude wrote it, with its count of steps, so it's seen as something to take rather than a
 * second way to show the code. When it arrives on a page that saw it written, it plays one
 * sequence (globals.css): the spinner gives way to the route, the count comes in, the tint crosses
 * the button and pulses out from it.
 */
export const LayoutSwitch = ({
  layout,
  overview,
  tour,
  steps = null,
  family = "Claude",
  onChange,
}: {
  readonly layout: Layout;
  /** The Feature flags menu's Overview switch is on. */
  readonly overview: boolean;
  readonly tour: TourSwitch;
  /** How many steps the tour has, once it's ready. */
  readonly steps?: number | null;
  /** Who writes the tour: "Claude". */
  readonly family?: string;
  readonly onChange: (layout: Layout) => void;
}) => {
  const writingId = useId();
  const stepsId = useId();
  // Said once, when a tour this page saw being written arrives.
  const [seen, setSeen] = useState<{ tour: TourSwitch; arrived: boolean }>({
    tour,
    arrived: false,
  });
  if (seen.tour !== tour) {
    setSeen({ tour, arrived: seen.arrived || (seen.tour === "writing" && tour === "ready") });
  }
  const writing = `${family} is still writing the tour`;
  const count =
    tour === "ready" && steps !== null ? `${steps} ${steps === 1 ? "step" : "steps"}` : null;
  const options: readonly { value: Layout; label: string; Icon: LucideIcon }[] = [
    { value: "map", label: "Code", Icon: CodeXmlIcon },
    ...(overview ? [{ value: "overview" as const, label: "Overview", Icon: NetworkIcon }] : []),
    ...(tour === null ? [] : [{ value: "tour" as const, label: "Tour", Icon: RouteIcon }]),
  ];
  return (
    // One segmented control, so its options read as one choice rather than as buttons each, on
    // the same track as All and Since your review, which can sit beside it.
    <ThumbTrack legend="Layout" slot="layout-switch">
      {options.map(({ value, label, Icon }) => {
        const disabled = value === "tour" && tour === "writing";
        return (
          <Tooltip key={value}>
            <TooltipTrigger
              render={
                disabled ? (
                  // A disabled toggle can't keep the focus, so a tooltip couldn't say why: a
                  // button can, drawn as the toggle it stands for.
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={false}
                    disabled
                    focusableWhenDisabled
                    aria-describedby={writingId}
                    className={cn(
                      THUMB_OPTION,
                      "aria-disabled:cursor-progress aria-disabled:opacity-100",
                      AI_TINT,
                    )}
                  />
                ) : (
                  <Toggle
                    size="sm"
                    className={cn(THUMB_OPTION, value === "tour" && AI_TINT)}
                    data-arrived={
                      (value === "tour" && seen.arrived && tour === "ready") || undefined
                    }
                    aria-describedby={value === "tour" && count !== null ? stepsId : undefined}
                    pressed={layout === value}
                    onPressedChange={(pressed) => {
                      if (pressed) onChange(value);
                    }}
                  />
                )
              }
            >
              {disabled ? (
                <Loader2Icon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Icon aria-hidden="true" data-slot={value === "tour" ? "tour-icon" : undefined} />
              )}
              <span className="max-2xl:sr-only">{label}</span>
              {value === "tour" && steps !== null && tour === "ready" && (
                // Kept at every width: it says how long the tour is. A grid of one track, so its
                // arrival can grow its width from nothing rather than push the bar at once.
                <span aria-hidden="true" data-slot="tour-count" className="inline-grid">
                  <span className="tabular min-w-0 overflow-hidden font-normal">{steps}</span>
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start">
              {disabled
                ? writing
                : value === "tour" && count !== null
                  ? `${label} · ${count}`
                  : label}
            </TooltipContent>
          </Tooltip>
        );
      })}
      {tour === "writing" && (
        <span id={writingId} hidden>
          {writing}
        </span>
      )}
      {count !== null && (
        <span id={stepsId} hidden>
          {count}
        </span>
      )}
      {/* There while the tour is written, so its arrival is read out. */}
      {(tour === "writing" || seen.arrived) && (
        <span role="status" className="sr-only">
          {seen.arrived && tour === "ready" ? "The tour is ready" : ""}
        </span>
      )}
    </ThumbTrack>
  );
};
