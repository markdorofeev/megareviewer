import {
  ChevronDownIcon,
  CircleCheckIcon,
  CircleXIcon,
  MessageSquareIcon,
  Undo2Icon,
} from "lucide-react";
import { useId } from "react";
import type { PublicationVerdict } from "../../../../src/domain/review/index.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../ui/dropdown-menu.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import { type BarButtons, menuLabel, type SubmitButton as SubmitState } from "./header-buttons.ts";

const MENU_ICONS = {
  approve: <CircleCheckIcon aria-hidden="true" className="text-review-approved" />,
  request_changes: <CircleXIcon aria-hidden="true" className="text-review-changes" />,
  comment: <MessageSquareIcon aria-hidden="true" />,
} as const satisfies Record<PublicationVerdict, unknown>;

const variantOf = (submit: SubmitState) =>
  !submit.filled ? "outline" : submit.main === "approve" ? "approve" : "default";

/**
 * The bar's end: Revoke approval while the reviewer's approval stands, and the split button that
 * sends a review, its main action Approve or Submit review… and the other verdicts in its menu.
 */
export const SubmitButtons = ({
  buttons,
  approving = false,
  revoking = false,
  onApprove,
  onRevoke,
  onSubmit,
}: {
  readonly buttons: BarButtons;
  readonly approving?: boolean;
  readonly revoking?: boolean;
  readonly onApprove: () => void;
  readonly onRevoke: () => void;
  /** Opens the dialog on the verdict. */
  readonly onSubmit: (verdict: PublicationVerdict) => void;
}) => {
  const { submit } = buttons;
  return (
    <>
      {buttons.revoke && (
        <Button
          variant="outline"
          data-slot="revoke-approval-button"
          disabled={revoking}
          onClick={onRevoke}
        >
          <Undo2Icon aria-hidden="true" />
          <span className="max-md:sr-only">{revoking ? "Revoking…" : "Revoke approval"}</span>
        </Button>
      )}
      {submit !== null && (
        // biome-ignore lint/a11y/useSemanticElements: a split button's two halves, not a form's fields.
        <span role="group" aria-label="Submit review" className="flex shrink-0 items-center">
          {submit.main === "approve" ? (
            <ApproveButton
              submit={submit}
              approving={approving}
              split={submit.menu.length > 0}
              onApprove={onApprove}
            />
          ) : (
            <Button
              variant={variantOf(submit)}
              data-slot="publish-button"
              aria-haspopup="dialog"
              className={cn(submit.menu.length > 0 && "rounded-r-none border-r-0")}
              onClick={() => onSubmit("comment")}
            >
              {/* Below 1024px "Submit…"; a screen reader hears it all. */}
              <span className="max-lg:sr-only">Submit review…</span>
              <span aria-hidden="true" className="lg:hidden">
                Submit…
              </span>
              {submit.count > 0 && (
                <span className="tabular rounded-full bg-primary-foreground px-1.5 text-caption text-primary">
                  {submit.count}
                  <span className="sr-only"> to post</span>
                </span>
              )}
            </Button>
          )}
          {submit.menu.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant={variantOf(submit)}
                    data-slot="submit-menu"
                    aria-label="Other verdicts"
                    className={cn(
                      "w-7 rounded-l-none px-0",
                      // Its left border divides it from the main action, which leaves its right one out.
                      submit.filled && "border-l-primary-foreground/30",
                    )}
                  />
                }
              >
                <ChevronDownIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                {submit.menu.map((verdict) => (
                  <DropdownMenuItem key={verdict} onClick={() => onSubmit(verdict)}>
                    {MENU_ICONS[verdict]}
                    {menuLabel(verdict, submit.count)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      )}
    </>
  );
};

/** Approve at once, or on the reviewer's own PR disabled, saying why on hover or focus. */
const ApproveButton = ({
  submit,
  approving,
  split,
  onApprove,
}: {
  readonly submit: SubmitState;
  readonly approving: boolean;
  readonly split: boolean;
  readonly onApprove: () => void;
}) => {
  const reasonId = useId();
  return (
    <>
      <Tooltip disabled={submit.disabledReason === null}>
        <TooltipTrigger
          render={
            <Button
              variant={variantOf(submit)}
              data-slot="approve-button"
              disabled={approving || submit.disabledReason !== null}
              focusableWhenDisabled
              aria-describedby={submit.disabledReason === null ? undefined : reasonId}
              className={cn(split && "rounded-r-none border-r-0")}
              onClick={onApprove}
            />
          }
        >
          <CircleCheckIcon
            aria-hidden="true"
            className={cn(!submit.filled && "text-review-approved")}
          />
          {/* Below 768px the icon alone; a screen reader still hears the word. */}
          <span className="max-md:sr-only">{approving ? "Approving…" : "Approve"}</span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {submit.disabledReason}
        </TooltipContent>
      </Tooltip>
      {submit.disabledReason !== null && (
        <span id={reasonId} hidden>
          {submit.disabledReason}
        </span>
      )}
    </>
  );
};
