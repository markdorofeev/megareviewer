import { Columns2Icon, type LucideIcon, Rows2Icon } from "lucide-react";
import type { DiffView } from "../../lib/diff-view.ts";
import { Toggle } from "../../ui/toggle.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";

const OPTIONS: readonly { value: DiffView; label: string; Icon: LucideIcon }[] = [
  { value: "unified", label: "Unified", Icon: Rows2Icon },
  { value: "split", label: "Side by side", Icon: Columns2Icon },
];

/** Unified or side by side, as two icons beside the tree's filter. */
export const DiffViewSwitch = ({
  value,
  onChange,
}: {
  readonly value: DiffView;
  readonly onChange: (view: DiffView) => void;
}) => (
  // Below 1280px the code is unified whatever is chosen, so there's no choice to show.
  <fieldset
    data-slot="diff-view-switch"
    className="flex shrink-0 items-center gap-0.5 rounded-md border border-input p-0.5 max-xl:hidden"
  >
    <legend className="sr-only">Diff</legend>
    {OPTIONS.map(({ value: option, label, Icon }) => (
      <Tooltip key={option}>
        <TooltipTrigger
          render={
            <Toggle
              size="sm"
              className="h-6 min-w-6 px-1"
              aria-label={label}
              pressed={value === option}
              onPressedChange={(pressed) => {
                if (pressed) onChange(option);
              }}
            />
          }
        >
          <Icon aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
    ))}
  </fieldset>
);
