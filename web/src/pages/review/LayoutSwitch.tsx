import { CodeXmlIcon, Loader2Icon, type LucideIcon, NetworkIcon, RouteIcon } from "lucide-react";
import { useId, useState } from "react";
import { KeyHint } from "../../review/index.ts";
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
 * The code, the overview, or the tour once there's one, at the start of the bar so it's in reach
 * wherever the reader is. Its words go below 1280px, where the bar needs the room, and stay its
 * accessible names. While the tour is written its button is in place, disabled, so the switch
 * doesn't grow and move the pager when it arrives.
 */
export const LayoutSwitch = ({
  layout,
  tour,
  family = "Claude",
  onChange,
}: {
  readonly layout: Layout;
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
    { value: "overview", label: "Overview", Icon: NetworkIcon },
    ...(tour === null ? [] : [{ value: "tour" as const, label: "Tour", Icon: RouteIcon }]),
  ];
  return (
    <fieldset data-slot="layout-switch" className="flex shrink-0 items-center gap-1">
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
                    variant="outline"
                    size="sm"
                    aria-pressed={false}
                    disabled
                    focusableWhenDisabled
                    aria-describedby={writingId}
                    className="border-input bg-transparent aria-disabled:cursor-progress"
                  />
                ) : (
                  <Toggle
                    variant="outline"
                    size="sm"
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
              <span className="max-xl:sr-only">{label}</span>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start">
              {disabled ? (
                writing
              ) : (
                <>
                  {label}
                  <KeyHint id="toggleLayout" />
                </>
              )}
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
