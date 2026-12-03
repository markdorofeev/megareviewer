import { CodeXmlIcon, Loader2Icon, type LucideIcon, NetworkIcon, RouteIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "../../ui/button.tsx";
import { Toggle } from "../../ui/toggle.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import type { Layout } from "./model.ts";

/**
 * Where the tour is: there to switch to, still being written after the review has landed, or
 * nothing, when no run asked for one or it couldn't be written.
 */
export type TourSwitch = "ready" | "writing" | null;

/**
 * The code, the overview while it's on, or the tour once there's one, at the start of the bar so
 * it's in reach wherever the reader is. Its words go below 1536px, where the bar needs the room,
 * and stay its accessible names. While the tour is written its button is in place, disabled, so
 * the switch doesn't grow and move the pager when it arrives.
 */
export const LayoutSwitch = ({
  layout,
  overview,
  tour,
  family = "Claude",
  onChange,
}: {
  readonly layout: Layout;
  /** The Display menu's Overview switch is on. */
  readonly overview: boolean;
  readonly tour: TourSwitch;
  /** Who writes the tour: "Claude". */
  readonly family?: string;
  readonly onChange: (layout: Layout) => void;
}) => {
  const writingId = useId();
  // Said once, when a tour this page saw being written arrives.
  const [seen, setSeen] = useState<{ tour: TourSwitch; arrived: boolean }>({
    tour,
    arrived: false,
  });
  if (seen.tour !== tour) {
    setSeen({ tour, arrived: seen.arrived || (seen.tour === "writing" && tour === "ready") });
  }
  const writing = `${family} is still writing the tour`;
  const options: readonly { value: Layout; label: string; Icon: LucideIcon }[] = [
    { value: "map", label: "Code", Icon: CodeXmlIcon },
    ...(overview ? [{ value: "overview" as const, label: "Overview", Icon: NetworkIcon }] : []),
    ...(tour === null ? [] : [{ value: "tour" as const, label: "Tour", Icon: RouteIcon }]),
  ];
  return (
    // One segmented control, so its options read as one choice rather than as buttons each.
    <fieldset
      data-slot="layout-switch"
      className="flex shrink-0 items-center gap-0.5 rounded-md border border-input p-0.5"
    >
      <legend className="sr-only">Layout</legend>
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
                    className="h-6 aria-disabled:cursor-progress"
                  />
                ) : (
                  <Toggle
                    size="sm"
                    className="h-6"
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
                <Icon aria-hidden="true" />
              )}
              <span className="max-2xl:sr-only">{label}</span>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start">
              {disabled ? writing : label}
            </TooltipContent>
          </Tooltip>
        );
      })}
      {tour === "writing" && (
        <span id={writingId} hidden>
          {writing}
        </span>
      )}
      {/* There while the tour is written, so its arrival is read out. */}
      {(tour === "writing" || seen.arrived) && (
        <span role="status" className="sr-only">
          {seen.arrived && tour === "ready" ? "The tour is ready" : ""}
        </span>
      )}
    </fieldset>
  );
};
