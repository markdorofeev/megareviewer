import {
  BugIcon,
  ChevronDownIcon,
  InfoIcon,
  Loader2Icon,
  LockIcon,
  type LucideIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";
import type { HarnessUse } from "../../../../contracts/index.ts";
import {
  type Analysis,
  type FindingType,
  hasModelRun,
  MODEL_STAGES,
  modelFamily,
  modelRunnable,
  type Point,
  type WrittenFinding,
} from "../../../../src/domain/review/index.ts";

const NONE_WRITTEN: readonly WrittenFinding[] = [];

/** What the model's element reads of an analysis: how far its run got, on what, and how it ended. */
export type ClaudeRun = Pick<
  Analysis,
  "status" | "stages" | "modelError" | "modelOption" | "usage"
> &
  Partial<Pick<Analysis, "guardrails">>;

/**
 * Why a run whose review has landed can't be run again or taken off yet: its tour is still being
 * written, or its guardrail call is still running. Null once nothing of it runs.
 */
export const stillEnding = (
  run: Pick<Analysis, "stages"> & Partial<Pick<Analysis, "guardrails">>,
  family: string,
): string | null =>
  run.stages.steps === "running" || run.stages.steps === "pending"
    ? `${family} is still writing the tour`
    : run.guardrails === "running"
      ? `${family} is still looking for checks that could catch its findings`
      : null;

import { SEVERITY_STATUS } from "../../lib/status.ts";
import { cn, cssVars } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import { ModelMenu } from "./ModelMenu.tsx";
import type { ModelChoice } from "./model-choice.ts";
import { SeverityChip } from "./PointCard.tsx";
import { harnessLine } from "./useHarness.ts";

/** What the pager walks, when not every finding: the findings of a type, or the PR's threads. */
export type Narrowing = FindingType | "thread";

/**
 * The threads' chip, a toggle for whether the pager walks them. Landing, it rises in after the
 * pager, its count rolling up from zero (globals.css); the number is in the text for screen
 * readers, and drawn for the eye. Below 1536px the word gives way to the glyph and count, leaving
 * the pager and the stuck bar's title their room.
 */
const ThreadChip = ({
  count,
  words,
  at,
  pressed,
  onPressed,
  label,
}: {
  readonly count: number;
  /** The word after the count, one and many: "thread" and "threads", or "unresolved" for both. */
  readonly words: readonly [string, string];
  readonly at: number;
  readonly pressed: boolean;
  readonly onPressed: (pressed: boolean) => void;
  readonly label: string;
}) => {
  const [one, many] = words;
  return (
    <button
      type="button"
      data-slot="thread-chip"
      data-land="rise"
      aria-pressed={pressed}
      aria-label={label}
      style={cssVars({ "--landing-i": at })}
      onClick={() => onPressed(!pressed)}
      className={cn(
        // Quiet beside the findings, which matter more: no border until it's pressed, and then
        // one in its text's color, so pressed isn't told by color alone.
        "flex min-h-6 shrink-0 items-center gap-1.5 rounded-md border border-transparent px-1.5 text-caption text-muted-foreground hover:text-foreground aria-pressed:border-current aria-pressed:text-foreground",
      )}
    >
      <MessageSquareIcon aria-hidden="true" className="size-3.5" />
      <span>
        <span
          data-slot="count-up"
          aria-hidden="true"
          className="tabular"
          style={cssVars({ "--count": count })}
        />
        <span className="sr-only">{count}</span>{" "}
        <span className="max-2xl:sr-only">{count === 1 ? one : many}</span>
      </span>
    </button>
  );
};

type AiVariant = "ai" | "ai-strong" | "ai-quiet" | "ai-invite";

/**
 * The AI review's split button: its action, and beside it the arrow that opens the model choice.
 * Tinted, never filled: AI reads apart from committing a review. Before a run it invites: a
 * gradient border with a glow, which pulses once when the page opens. Its tooltip names the model and
 * who pays, or why nothing can run, when the button stays focusable but disabled. Busy while
 * Claude runs: not clickable, with a spinner, and how far it got for screen readers.
 */
const AiSplit = ({
  choice,
  variant,
  compact,
  size: sizeAs = null,
  icon: Icon,
  label,
  note,
  detail = null,
  locked = false,
  disabled = false,
  busy = null,
  written = null,
  name = null,
  slot,
  onClick,
}: {
  readonly choice: ModelChoice;
  readonly variant: AiVariant;
  /** Small, after the chips; full size where it's the row's call to action. */
  readonly compact: boolean;
  /** Smaller still, in a line of text. */
  readonly size?: "xs" | null;
  readonly icon: LucideIcon;
  readonly label: ReactNode;
  readonly note: string | null;
  /** A line under the note. */
  readonly detail?: string | null;
  /** Nothing can run: the note says why. */
  readonly locked?: boolean;
  readonly disabled?: boolean;
  /** Claude is running: what a screen reader hears of it. */
  readonly busy?: string | null;
  /** While busy, what the button opens: the findings written so far. */
  readonly written?: ReactNode;
  /** The label's words in full, for its accessible name where the label hides some. */
  readonly name?: string | null;
  readonly slot: string;
  readonly onClick?: () => void;
}) => {
  const descriptionId = useId();
  const size = sizeAs ?? (compact ? "sm" : "default");
  const button = (
    <Button
      variant={variant}
      size={size}
      data-slot={slot}
      disabled={disabled || busy !== null}
      focusableWhenDisabled
      aria-describedby={note === null ? undefined : descriptionId}
      onClick={onClick}
      className={cn(
        "rounded-r-none border-r-0",
        // Busy isn't unavailable: it reads at full strength.
        busy !== null && "aria-disabled:cursor-progress aria-disabled:opacity-100",
      )}
    />
  );
  const opens = busy !== null && written !== null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a split button's two halves, not a form's fields.
    <span
      role="group"
      aria-label="AI review"
      data-slot={variant === "ai-invite" ? "ai-invite" : undefined}
      className={cn(
        "flex shrink-0 items-center",
        // Its buttons' borders are transparent, so this gradient is their border.
        variant === "ai-invite" && "rounded-md bg-linear-to-r from-primary to-ai-accent shadow-ai",
      )}
    >
      {opens ? (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant={variant}
                size={size}
                data-slot={slot}
                aria-label={`${name ?? ""}, show them`}
                className="rounded-r-none border-r-0"
              />
            }
          >
            <Icon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            {label}
            <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="max-h-[min(28rem,calc(100dvh-var(--review-bar-h,3.25rem)-1rem))] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
          >
            {written}
          </PopoverContent>
        </Popover>
      ) : (
        <Tooltip disabled={note === null}>
          <TooltipTrigger render={button}>
            <Icon
              aria-hidden="true"
              className={cn(
                busy !== null && "animate-spin motion-reduce:animate-none",
                variant === "ai-invite" && "text-ai-accent",
              )}
            />
            {label}
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start">
            {locked && <InfoIcon aria-hidden="true" className="size-3.5 shrink-0" />}
            {detail === null ? (
              note
            ) : (
              <span className="flex flex-col gap-0.5">
                <span>{note}</span>
                <span>{detail}</span>
              </span>
            )}
          </TooltipContent>
        </Tooltip>
      )}
      {/* The tooltip is for the eye; a screen reader reads the same words as the description. */}
      {note !== null && (
        <span id={descriptionId} hidden>
          {detail === null ? note : `${note}. ${detail}`}
        </span>
      )}
      <ModelMenu
        choice={choice}
        disabled={busy !== null || disabled || choice.options.length === 0}
        variant={variant}
        size={size}
      />
      {busy !== null && (
        <span role="status" className="sr-only">
          {busy}
        </span>
      )}
    </span>
  );
};

/**
 * The findings the findings pass has written so far, in the answer's order, as text: they're the
 * model's words before megareviewer's checks, and their cards land with the review.
 */
export const WrittenList = ({
  findings,
  family,
}: {
  readonly findings: readonly WrittenFinding[];
  readonly family: string;
}) => {
  const titleId = useId();
  return (
    <div data-slot="written-findings" className="flex flex-col gap-1.5">
      <p id={titleId} className="text-caption text-muted-foreground">
        As {family} writes them, not checked yet: they land with the review.
      </p>
      <ol aria-label="Findings written so far" className="flex flex-col">
        {findings.map((finding, index) => (
          <li
            // The list only grows while it's written, and starts again from empty.
            // biome-ignore lint/suspicious/noArrayIndexKey: the answer's order is the identity here.
            key={index}
            className="flex min-h-7 items-center gap-2 px-2 py-1"
          >
            <BugIcon
              aria-hidden="true"
              className={cn("size-3.5 shrink-0", SEVERITY_TEXT[finding.severity])}
            />
            <SeverityChip severity={finding.severity} />
            <span className="min-w-0 flex-1">{finding.title}</span>
          </li>
        ))}
      </ol>
    </div>
  );
};

const SEVERITY_TEXT = {
  blocking: "text-severity-blocker",
  major: "text-severity-major",
  minor: "text-severity-minor",
} as const satisfies Record<WrittenFinding["severity"], string>;

/** The passes whose results aren't in, and why, when a run ended early. */
const missingNote = (analysis: ClaudeRun): string | null => {
  const missing = MODEL_STAGES.filter((stage) => analysis.stages[stage] !== "done");
  if (missing.length === 0 || analysis.modelError === null) return null;
  return `${missing.join(", ")} missing: ${analysis.modelError.message}`;
};

/** New commits since the analysis: the split's action reads them as a new one. */
export interface Reanalyze {
  readonly starting: boolean;
  readonly onReanalyze: () => void;
}

/**
 * The AI review in the bar. First the pager, through Claude's findings or the PR's threads, and
 * the threads' chip, a toggle for which it walks; then, after a divider, the AI review's split
 * button while there's something to do about it: Request AI review before a run, with a line of
 * what it would do; Reviewing while it runs; Try again after a run that didn't finish; Re-analyze
 * when the PR has new commits. Re-run, never urgent, is on the AI review's line in the header.
 */
export const ClaudeElement = ({
  analysis,
  choice,
  running,
  written = NONE_WRITTEN,
  starting,
  error,
  points,
  leftOut = 0,
  threads = null,
  narrowed,
  onNarrow,
  onRun,
  reanalyze = null,
  filesChanged = null,
  harness = null,
  children,
}: {
  readonly analysis: ClaudeRun;
  /** The models the reviewer can choose, and the one Request AI review runs. */
  readonly choice: ModelChoice;
  readonly running: boolean;
  /** While it runs, the findings written so far, which its label counts. */
  readonly written?: readonly WrittenFinding[];
  readonly starting: boolean;
  /** Why the last request to start it was refused. */
  readonly error: string | null;
  /** The points the stepper walks: all but those folded as left out by a preference. */
  readonly points: readonly Point[];
  /** How many points are folded as left out, said when there's nothing else to say. */
  readonly leftOut?: number;
  /** The threads the pager can walk, for their chip after it; null without any. */
  readonly threads?: {
    readonly count: number;
    readonly words: readonly [string, string];
    readonly label: string;
  } | null;
  /** Whether the threads' chip is pressed. */
  readonly narrowed: Narrowing | null;
  readonly onNarrow: (kind: "thread" | null) => void;
  readonly onRun: () => void;
  /** The PR has new commits since the analysis. */
  readonly reanalyze?: Reanalyze | null;
  /** How many files the PR changes, for what a run would cover. */
  readonly filesChanged?: number | null;
  /** What a run would read of the repository's harness. */
  readonly harness?: HarnessUse | null;
  /** The pager through the findings or the threads. */
  readonly children?: ReactNode;
}) => {
  // The run's model once it has one; before, the one the reviewer would run.
  const family = modelFamily(analysis.modelOption ?? choice.chosen);
  const hasStepper = children !== undefined && children !== null && children !== false;
  const { chosen, locked } = choice;
  const runNote =
    locked ?? (chosen === null ? null : `Runs ${chosen.modelName} through ${chosen.via}`);
  const runDetail = locked !== null || chosen === null ? null : harnessLine(harness);
  const runDisabled = starting || locked !== null || chosen === null;
  const ran = hasModelRun(analysis);
  const runnable = modelRunnable(analysis);
  const failed = analysis.modelError;

  const receipt = !running && points.length > 0;
  // The pager lands first, then the threads' chip, then what follows them.
  const chips = receipt ? (hasStepper ? 1 : 0) + (threads === null ? 0 : 1) : 0;
  const after = (at: number) =>
    receipt ? { "data-land": "rise", style: cssVars({ "--landing-i": chips + at }) } : {};

  // The review's passes: the tour lands after them, so it isn't counted.
  const passes = MODEL_STAGES;
  const done = passes.filter((stage) => analysis.stages[stage] === "done").length;
  const count = written.length;
  const split = running ? (
    <AiSplit
      choice={choice}
      variant="ai-quiet"
      compact
      icon={Loader2Icon}
      label={
        count === 0 ? (
          `Reviewing · ${done} of ${passes.length}`
        ) : (
          // Below 640px the count alone; a screen reader hears it all.
          <>
            <span className="max-sm:sr-only">Reviewing · </span>
            <span className="tabular">{count}</span>
            <span className="max-sm:sr-only"> {count === 1 ? "finding" : "findings"} so far</span>
          </>
        )
      }
      name={`Reviewing · ${count} ${count === 1 ? "finding" : "findings"} so far`}
      note={null}
      busy={`${family} is reading this PR, ${done} of ${passes.length} passes done`}
      written={count === 0 ? null : <WrittenList findings={written} family={family} />}
      slot="claude-running"
    />
  ) : reanalyze !== null ? (
    <AiSplit
      choice={choice}
      variant="ai-strong"
      compact={ran}
      icon={RefreshCwIcon}
      label={reanalyze.starting ? "Starting…" : "Re-analyze · new commits"}
      note="Reads the PR's new commits as a new analysis"
      disabled={reanalyze.starting}
      slot="reanalyze"
      onClick={reanalyze.onReanalyze}
    />
  ) : runnable ? (
    <AiSplit
      choice={choice}
      variant={failed !== null ? "ai-quiet" : locked !== null ? "ai" : "ai-invite"}
      compact={points.length > 0}
      icon={locked !== null ? LockIcon : failed === null ? SparklesIcon : RefreshCwIcon}
      label={
        starting ? (
          "Starting…"
        ) : failed === null ? (
          // Below 640px the bar keeps "AI review"; a screen reader hears it all.
          <>
            <span className="max-sm:sr-only">Request AI review</span>
            <span aria-hidden="true" className="sm:hidden">
              AI review
            </span>
          </>
        ) : (
          "Try again"
        )
      }
      note={runNote}
      detail={runDetail}
      locked={locked !== null}
      disabled={runDisabled}
      slot="request-review"
      onClick={onRun}
    />
  ) : null;

  // Before any run: what one would do, beside the button.
  const prompt = !running && reanalyze === null && !ran && (
    <span className="flex min-w-0 items-center gap-2 whitespace-nowrap text-muted-foreground max-lg:hidden">
      <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
      <span className="font-semibold text-foreground">No AI review yet</span>
      {filesChanged !== null && filesChanged > 0 && (
        <span className="truncate max-xl:hidden">
          Find bugs across {filesChanged} {filesChanged === 1 ? "file" : "files"}
        </span>
      )}
    </span>
  );

  const reason =
    error ??
    (points.length > 0 ? missingNote(analysis) : null) ??
    (failed === null || points.length > 0 ? null : `${family} couldn't finish: ${failed.message}`);

  // Claude ran and found nothing to raise.
  const nothing = !running &&
    !runnable &&
    points.length === 0 &&
    analysis.stages.findings === "done" && (
      <span
        data-slot="claude-receipt"
        data-land="fade"
        className="shrink-0 whitespace-nowrap text-muted-foreground"
      >
        <span aria-hidden="true">✓ </span>
        {family} found nothing to raise
        {leftOut > 0 && `, and left out ${leftOut} by your preferences`}
      </span>
    );

  const left = receipt ? (
    <span data-slot="claude-receipt" className="flex min-w-0 items-center gap-1.5">
      {hasStepper && (
        <span
          data-land="rise"
          style={cssVars({ "--landing-i": 0 })}
          className="flex min-w-0 items-center"
        >
          {children}
        </span>
      )}
      {threads !== null && (
        <ThreadChip
          count={threads.count}
          words={threads.words}
          label={threads.label}
          at={hasStepper ? 1 : 0}
          pressed={narrowed === "thread"}
          onPressed={(pressed) => onNarrow(pressed ? "thread" : null)}
        />
      )}
    </span>
  ) : (
    (nothing !== false || hasStepper) && (
      <span className="flex min-w-0 items-center gap-2">
        {nothing}
        {hasStepper && <span className="flex min-w-0 items-center">{children}</span>}
      </span>
    )
  );

  return (
    <span className="flex min-w-0 items-center gap-2">
      {left}
      {(prompt !== false || split !== null) && (
        <span
          {...after(1)}
          className={cn(
            "flex min-w-0 shrink-0 items-center gap-2",
            left !== false && "border-l pl-2",
          )}
        >
          {prompt}
          {split}
        </span>
      )}
      {reason !== null && (
        // The bar is one row: a long reason is cut there, down to 128px before the pager gives any
        // room, and whole on hover and when read out.
        <span
          {...after(2)}
          role="alert"
          title={reason}
          className="min-w-32 shrink-[999] truncate text-caption text-destructive max-md:max-w-60"
        >
          {reason}
        </span>
      )}
    </span>
  );
};

/**
 * Re-run, at the end of the AI review's line in the header once a run has finished: asks, then
 * takes the run off and runs again. Disabled, saying why, while its tour or guardrail call runs.
 */
export const RerunButton = ({
  analysis,
  choice,
  starting,
  harness = null,
  onRerun,
}: {
  readonly analysis: ClaudeRun;
  readonly choice: ModelChoice;
  readonly starting: boolean;
  /** What a run would read of the repository's harness. */
  readonly harness?: HarnessUse | null;
  readonly onRerun: () => void;
}) => {
  const family = modelFamily(analysis.modelOption ?? choice.chosen);
  const { chosen, locked } = choice;
  const ending = stillEnding(analysis, family);
  return (
    <AiSplit
      choice={choice}
      variant="ai-quiet"
      compact
      size="xs"
      icon={RefreshCwIcon}
      label={starting ? "Starting…" : "Re-run"}
      note={
        ending ??
        locked ??
        (chosen === null ? null : `Runs ${chosen.modelName} through ${chosen.via} again`)
      }
      detail={ending === null && locked === null && chosen !== null ? harnessLine(harness) : null}
      locked={ending === null && locked !== null}
      disabled={starting || locked !== null || chosen === null || ending !== null}
      slot="rerun"
      onClick={onRerun}
    />
  );
};
