import { useId, useState } from "react";
import type { RemovedModelRun } from "../../../../contracts/index.ts";
import type { AnalysisId } from "../../../../src/domain/review/index.ts";
import { errorMessage, useApi, useMutation } from "../../api/index.ts";
import { DANGER } from "../../review/shell/banners.ts";
import { Button } from "../../ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import { Dialog } from "./Dialog.tsx";

/**
 * Takes Claude's run off the analysis, after asking, so the passes can be tried again. While
 * something of the run still runs it's disabled, and says why.
 */
export const RemoveModelRun = ({
  analysisId,
  family,
  blocked = null,
  onRemoved,
}: {
  readonly analysisId: AnalysisId;
  /** Who made the run's points: "Claude". */
  readonly family: string;
  /** Why it can't be removed yet. */
  readonly blocked?: string | null;
  /** With the analysis as it is without the run. */
  readonly onRemoved: (removed: RemovedModelRun) => void;
}) => {
  const { client } = useApi();
  const remove = useMutation(client.removeModelRun);
  const [asking, setAsking] = useState(false);
  const blockedId = useId();

  return (
    <>
      <Tooltip disabled={blocked === null}>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              disabled={blocked !== null}
              focusableWhenDisabled
              aria-describedby={blocked === null ? undefined : blockedId}
              onClick={() => setAsking(true)}
            />
          }
        >
          Remove AI review…
        </TooltipTrigger>
        <TooltipContent side="top" align="end">
          {blocked}
        </TooltipContent>
      </Tooltip>
      {blocked !== null && (
        <span id={blockedId} hidden>
          {blocked}
        </span>
      )}
      {asking && (
        <Dialog
          title="Remove AI review"
          onClose={() => {
            setAsking(false);
            remove.reset();
          }}
        >
          <p className="text-ui">
            {family}'s intent and findings go, with what you did with them, and the code's analysis
            is back as it was. Your comments stay. Request AI review runs a model again, the same or
            another.
          </p>
          {remove.error !== null && (
            <p className={DANGER} role="alert">
              Couldn't remove it. {errorMessage(remove.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" data-autofocus onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.pending}
              onClick={async () => {
                const removed = await remove.run(analysisId);
                if (!removed.ok) return;
                setAsking(false);
                onRemoved(removed.value);
              }}
            >
              {remove.pending ? "Removing…" : "Remove"}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
};
