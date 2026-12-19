import { useState } from "react";
import type { ThreadFixCheck } from "../../../../contracts/index.ts";
import type { CodeFacts, FixCheck, FixVerdict } from "../../../../src/domain/review/index.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";

/** Each verdict's glyph and word: the pill says it in both, never by a color alone. */
export const VERDICT: Readonly<
  Record<FixVerdict, { readonly glyph: string; readonly word: string }>
> = {
  addressed: { glyph: "✓", word: "Addressed" },
  partly: { glyph: "≈", word: "Partly" },
  "not-addressed": { glyph: "✕", word: "Not addressed" },
  explained: { glyph: "↩", word: "Explained" },
  unclear: { glyph: "?", word: "Unclear" },
};

const PILL =
  "inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-caption font-medium";

/**
 * Whether a check landed while it was shown: it was checking when the mark first rendered, and
 * isn't now. A check that was done when the page came stands still.
 */
const useLanded = (check: FixCheck | null): boolean => {
  const [sawChecking, setSawChecking] = useState(check?.state === "checking");
  if (check?.state === "checking" && !sawChecking) setSawChecking(true);
  return sawChecking && check !== null && check.state !== "checking";
};

/** A verdict as a pill: addressed solid in inverted ink, the strongest mark; the rest outlined. */
export const VerdictPill = ({
  verdict,
  landed = false,
}: {
  readonly verdict: FixVerdict;
  readonly landed?: boolean;
}) => {
  const { glyph, word } = VERDICT[verdict];
  return (
    <span
      data-slot="fix-verdict"
      data-verdict={verdict}
      data-landed={landed || undefined}
      className={cn(
        PILL,
        verdict === "addressed"
          ? "bg-foreground text-background"
          : "border border-foreground text-foreground",
        landed && "fix-landed",
      )}
    >
      <span aria-hidden="true">{glyph}</span>
      {word}
    </span>
  );
};

/**
 * Claude's check of a thread where it stands: a shimmer while it's checked, its verdict once it
 * lands, or a small strip saying it couldn't, with why on hover and Retry. Nothing without one.
 */
export const FixMark = ({
  fix,
  onRetry,
}: {
  readonly fix: ThreadFixCheck | undefined;
  readonly onRetry?: () => void;
}) => {
  const check = fix?.check ?? null;
  const landed = useLanded(check);
  if (check === null) return null;
  if (check.state === "checking") {
    return (
      <span
        data-slot="fix-checking"
        className="inline-flex h-5 w-24 shrink-0 animate-pulse rounded-full bg-muted"
      >
        <span className="sr-only">Checking</span>
      </span>
    );
  }
  if (check.state === "failed" || check.verdict === null) {
    return (
      <span
        data-slot="fix-failed"
        className={cn("inline-flex shrink-0 items-center gap-1", landed && "fix-landed")}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the reason is on hover and focus.
                tabIndex={0}
                className="inline-flex h-5 items-center gap-1 rounded-sm border border-muted-foreground bg-muted px-1.5 text-caption text-foreground"
              />
            }
          >
            <span aria-hidden="true">ⓘ</span>
            Couldn't check
          </TooltipTrigger>
          <TooltipContent>{check.error ?? "The check didn't answer"}</TooltipContent>
        </Tooltip>
        {onRetry !== undefined && (
          <Button variant="ghost" size="xs" onClick={onRetry}>
            Retry
          </Button>
        )}
      </span>
    );
  }
  return <VerdictPill verdict={check.verdict} landed={landed} />;
};

/** What the code shows about a thread since the last review, in small grey words after its mark. */
export const Facts = ({ facts }: { readonly facts: CodeFacts }) =>
  !facts.touched && facts.tested === null ? null : (
    <span data-slot="fix-facts" className="flex shrink-0 gap-2 text-caption text-muted-foreground">
      {facts.touched && <span>touched</span>}
      {facts.tested !== null && (
        <span>
          tested in <code className="font-mono">{facts.tested.path.split("/").at(-1)}</code>
        </span>
      )}
    </span>
  );
