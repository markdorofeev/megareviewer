import { CodeIcon, RouteIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Point, PointState, Severity } from "../../../../src/domain/review/index.ts";
import { holdInPlace } from "../../lib/held-scroll.ts";
import { FINDING_STATUS, POINT_TONE, pointTone, SEVERITY_STATUS } from "../../lib/status.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { ModelText } from "./IntentLine.tsx";
import type { TourExcerpt, TourStep, TourView } from "./tour.ts";

// The Understand layout with a tour: the steps' sentences, the steps, then Claude's findings on no
// step. The window scrolls; from 1024px the sentences stay beside the steps, under the bar.

export const stepAnchor = (number: number): string => `tour-step-${number}`;

const linesLabel = (excerpt: TourExcerpt): string => {
  const { startLine, line, side } = excerpt.lines;
  const range = startLine === line ? `line ${line}` : `lines ${startLine}–${line}`;
  return side === "old" ? `base ${range}` : range;
};

const StepNumber = ({
  number,
  current,
}: {
  readonly number: number;
  readonly current: boolean;
}) => (
  <span
    className={cn(
      "inline-flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-primary font-semibold text-caption tabular-nums",
      current ? "bg-primary text-primary-foreground" : "text-primary",
    )}
  >
    {number}
  </span>
);

const SEVERITIES: readonly Severity[] = ["blocking", "major", "minor"];

/** The findings on a step that aren't dismissed: each severity's glyph and count. */
const StepFindings = ({
  points,
  stateOf,
}: {
  readonly points: readonly Point[];
  readonly stateOf: (point: Point) => PointState;
}) => {
  const counts = SEVERITIES.flatMap((severity) => {
    const count = points.filter(
      (point) => point.severity === severity && stateOf(point) !== "dismissed",
    ).length;
    return count === 0 ? [] : [{ severity, count }];
  });
  if (counts.length === 0) return null;
  return (
    <span
      data-slot="step-findings"
      className="ml-auto flex shrink-0 gap-1.5 pl-1 font-semibold text-caption tabular-nums"
    >
      {counts.map(({ severity, count }) => (
        <span key={severity} className={POINT_TONE[severity].text}>
          <span aria-hidden="true">
            {SEVERITY_STATUS[severity].glyph}
            {count}
          </span>
          <span className="sr-only">
            , {count} {SEVERITY_STATUS[severity].label} {count === 1 ? "finding" : "findings"}
          </span>
        </span>
      ))}
    </span>
  );
};

/** The steps' sentences, the tour at a glance, each a link to its step. */
const StepList = ({
  tour,
  current,
  stateOf,
  onGoToStep,
}: {
  readonly tour: TourView;
  readonly current: number | null;
  readonly stateOf: (point: Point) => PointState;
  readonly onGoToStep: (number: number) => void;
}) => {
  const list = useRef<HTMLElement>(null);
  // The rail scrolls on its own when the steps outgrow the window; the current one stays in it.
  useEffect(() => {
    const rail = list.current;
    if (current === null || rail === null || rail.scrollHeight <= rail.clientHeight) return;
    const item = rail.querySelector<HTMLElement>(`a[href="#${stepAnchor(current)}"]`);
    if (item === null) return;
    const top = item.offsetTop - rail.offsetTop;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (top + item.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top + item.offsetHeight - rail.clientHeight;
    }
  }, [current]);
  return (
    <nav
      ref={list}
      aria-label="Steps"
      data-slot="tour-step-list"
      className="border-b py-3 lg:sticky lg:top-[var(--review-bar-h,0px)] lg:max-h-[calc(100vh-var(--review-bar-h,0px))] lg:overflow-y-auto lg:border-b-0 lg:py-5"
    >
      <ol className="flex flex-col gap-0.5">
        {tour.steps.map((step) => {
          const isCurrent = step.number === current;
          return (
            <li key={step.id}>
              <a
                href={`#${stepAnchor(step.number)}`}
                {...(isCurrent ? { "aria-current": "step" as const } : {})}
                onClick={(event) => {
                  event.preventDefault();
                  onGoToStep(step.number);
                }}
                className={cn(
                  "flex items-start gap-2 rounded-md px-2 py-1.5 text-foreground text-ui",
                  isCurrent ? "bg-ai-soft" : "hover:bg-accent",
                )}
              >
                <StepNumber number={step.number} current={isCurrent} />
                <span className="min-w-0">
                  <ModelText text={step.sentence} />
                </span>
                <StepFindings points={step.points} stateOf={stateOf} />
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

/** One of Claude's points as a chip: its icon and word, its title, a click to its card. */
const PointChip = ({
  point,
  state,
  onOpen,
  wide = false,
  after,
}: {
  readonly point: Point;
  readonly state: PointState;
  readonly onOpen: () => void;
  readonly wide?: boolean;
  readonly after?: ReactNode;
}) => {
  const { icon: Icon, label } = FINDING_STATUS;
  const dismissed = state === "dismissed";
  return (
    <button
      type="button"
      data-slot="tour-point"
      onClick={onOpen}
      className={cn(
        "flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-left text-body",
        wide ? "w-full max-w-4xl" : "w-fit max-w-full",
        POINT_TONE[pointTone(point)].chip,
      )}
    >
      <Icon aria-hidden="true" className="mt-1 size-3.5 shrink-0" />
      <span className="font-semibold">{label}</span>
      <span className={cn("min-w-0", dismissed && "line-through")}>
        <ModelText text={point.title} />
        {dismissed && <span className="sr-only">, dismissed</span>}
        {after}
      </span>
    </button>
  );
};

const StepSection = ({
  step,
  current,
  stateOf,
  renderExcerpt,
  onOpenPoint,
  onOpenInCode,
}: {
  readonly step: TourStep;
  readonly current: boolean;
  readonly stateOf: (point: Point) => PointState;
  readonly renderExcerpt: (excerpt: TourExcerpt) => ReactNode;
  readonly onOpenPoint: (point: Point) => void;
  readonly onOpenInCode: (step: TourStep, excerpt: TourExcerpt) => void;
}) => {
  const heading = `${stepAnchor(step.number)}-title`;
  return (
    <section
      id={stepAnchor(step.number)}
      data-slot="tour-step"
      aria-labelledby={heading}
      {...(current ? { "aria-current": "step" as const } : {})}
      className="grid grid-cols-[1.5rem_1fr] gap-x-2.5 border-b py-5 lg:grid-cols-[1.875rem_1fr]"
    >
      <span
        aria-hidden="true"
        className={cn(
          "text-right font-semibold text-heading tabular-nums",
          current ? "text-primary" : "text-muted-foreground",
        )}
      >
        {step.number}
      </span>
      <div className="flex min-w-0 flex-col gap-2.5">
        <h2 id={heading} tabIndex={-1} className="font-semibold text-heading outline-none">
          <span className="sr-only">Step {step.number}: </span>
          <ModelText text={step.sentence} />
        </h2>
        {step.points.length > 0 && (
          <div data-slot="tour-points" className="flex flex-col gap-1.5">
            {step.points.map((point) => (
              <PointChip
                key={point.id}
                point={point}
                state={stateOf(point)}
                onOpen={() => onOpenPoint(point)}
              />
            ))}
          </div>
        )}
        {step.excerpts.map((excerpt) => {
          const cut = excerpt.path.lastIndexOf("/") + 1;
          return (
            <div
              key={excerpt.key}
              data-slot="tour-card"
              className="mt-1 min-w-0 overflow-hidden rounded-lg border bg-card"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2">
                <span className="min-w-0 font-mono text-code-compact">
                  <span className="text-muted-foreground">{excerpt.path.slice(0, cut)}</span>
                  <span className="font-medium">{excerpt.path.slice(cut)}</span>
                </span>
                <span className="text-caption text-muted-foreground">{linesLabel(excerpt)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-primary"
                  aria-label={`Open ${excerpt.path} ${linesLabel(excerpt)} in code`}
                  onClick={() => onOpenInCode(step, excerpt)}
                >
                  <CodeIcon aria-hidden="true" />
                  Open in code
                </Button>
              </div>
              {renderExcerpt(excerpt)}
            </div>
          );
        })}
      </div>
    </section>
  );
};

/** Claude's findings on no step; null when every one is on a step. */
const TourEnd = ({
  tour,
  stateOf,
  onOpenPoint,
}: {
  readonly tour: TourView;
  readonly stateOf: (point: Point) => PointState;
  readonly onOpenPoint: (point: Point) => void;
}) => {
  if (tour.outside.length === 0) return null;
  return (
    <section
      aria-label="After the tour"
      data-slot="tour-end"
      className="flex flex-col gap-1.5 py-6 lg:pl-10"
    >
      <h2 className="font-semibold text-body">Findings outside the steps</h2>
      {tour.outside.map((point) => (
        <PointChip
          key={point.id}
          point={point}
          state={stateOf(point)}
          wide
          onOpen={() => onOpenPoint(point)}
          after={
            point.path === null ? null : (
              <span className="font-mono text-code-compact">
                {" "}
                · {point.path.slice(point.path.lastIndexOf("/") + 1)}
              </span>
            )
          }
        />
      ))}
    </section>
  );
};

/** How far down the window the review bar reaches once it's stuck: what a step is scrolled under. */
const barHeight = () =>
  document.querySelector("[data-slot=review-bar]")?.getBoundingClientRect().height ?? 0;

/** The step whose top last passed under the bar, as the window scrolls. */
const useCurrentStep = (container: React.RefObject<HTMLDivElement | null>, count: number) => {
  const [current, setCurrent] = useState<number | null>(count > 0 ? 1 : null);
  // A step the page went to stays current until the reader moves, whatever the geometry says.
  const pinned = useRef<number | null>(null);
  const pin = useCallback((step: number) => {
    pinned.current = step;
    setCurrent(step);
  }, []);
  useEffect(() => {
    const unpin = () => {
      pinned.current = null;
    };
    const events = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const event of events) window.addEventListener(event, unpin, { passive: true });
    return () => {
      for (const event of events) window.removeEventListener(event, unpin);
    };
  }, []);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const root = container.current;
      if (root === null || pinned.current !== null) return;
      const line = barHeight() + 8;
      const sections = [...root.querySelectorAll<HTMLElement>("[data-slot=tour-step]")];
      let passed = sections.length > 0 ? 1 : null;
      sections.forEach((section, index) => {
        if (section.getBoundingClientRect().top <= line) passed = index + 1;
      });
      setCurrent(passed);
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [container]);
  return { current, pin };
};

/** Scrolls `element` to just under the bar, instantly: nothing moves on its own. */
const scrollUnderBar = (element: HTMLElement) => {
  const top = window.scrollY + element.getBoundingClientRect().top - barHeight() - 8;
  window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
};

export const Understand = ({
  tour,
  stateOf,
  renderExcerpt,
  onOpenPoint,
  onOpenInCode,
  onCurrentStep,
  landOn = null,
  byItself = false,
}: {
  readonly tour: TourView;
  readonly stateOf: (point: Point) => PointState;
  readonly renderExcerpt: (excerpt: TourExcerpt) => ReactNode;
  readonly onOpenPoint: (point: Point) => void;
  readonly onOpenInCode: (step: TourStep, excerpt: TourExcerpt) => void;
  /** Told the step now current as the window scrolls, to come back to it. */
  readonly onCurrentStep?: (number: number | null) => void;
  /** A step to go to once drawn, as when coming back from the code; 0 for the tour's top. */
  readonly landOn?: {
    readonly step: number;
    readonly n: number;
    /** Back from the code, where the window is put back as the reader left it: focus only. */
    readonly inPlace?: boolean;
  } | null;
  /** The page opened it, not the reviewer: it comes in with a transition of its own. */
  readonly byItself?: boolean;
}) => {
  const container = useRef<HTMLDivElement>(null);
  const { current, pin } = useCurrentStep(container, tour.steps.length);

  const reported = useRef(onCurrentStep);
  reported.current = onCurrentStep;
  useEffect(() => reported.current?.(current), [current]);

  const [going, setGoing] = useState<{ readonly step: number; readonly n: number } | null>(null);
  const goToStep = useCallback((step: number) => {
    setGoing((previous) => ({ step, n: (previous?.n ?? 0) + 1 }));
  }, []);
  // The step at the top under the bar, focused and current.
  useLayoutEffect(() => {
    if (going === null) return;
    const section = document.getElementById(stepAnchor(going.step));
    if (section === null) return;
    scrollUnderBar(section);
    section.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    pin(going.step);
    // Steps above it take their size once near the window, and would push it down.
    return holdInPlace("[data-slot=understand]", () => scrollUnderBar(section));
  }, [going, pin]);

  const landed = useRef<number | null>(null);
  useEffect(() => {
    if (landOn === null || landed.current === landOn.n) return;
    landed.current = landOn.n;
    if (landOn.inPlace === true) {
      document
        .getElementById(stepAnchor(landOn.step))
        ?.querySelector<HTMLElement>("h2")
        ?.focus({ preventScroll: true });
      if (landOn.step > 0) pin(landOn.step);
      return;
    }
    if (landOn.step > 0) return goToStep(landOn.step);
    const root = container.current;
    if (root === null) return;
    const top = window.scrollY + root.getBoundingClientRect().top - barHeight() - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  }, [landOn, goToStep, pin]);

  return (
    <div
      ref={container}
      data-slot="understand"
      data-opened={byItself ? "by-itself" : undefined}
      className="grid min-w-0 items-start gap-x-8 lg:grid-cols-[18rem_minmax(0,1fr)]"
    >
      <StepList tour={tour} current={current} stateOf={stateOf} onGoToStep={goToStep} />
      <section className="min-w-0 max-w-[73.75rem]" aria-label="Tour steps">
        {tour.steps.map((step) => (
          <StepSection
            key={step.id}
            step={step}
            current={step.number === current}
            stateOf={stateOf}
            renderExcerpt={renderExcerpt}
            onOpenPoint={onOpenPoint}
            onOpenInCode={onOpenInCode}
          />
        ))}
        <TourEnd tour={tour} stateOf={stateOf} onOpenPoint={onOpenPoint} />
      </section>
    </div>
  );
};

/** The landing label's anchor, which Open in code scrolls to. */
export const TOUR_LANDING = "tour-landing";

/** Over the excerpt's lines in the map: which step of the tour they are. */
export const TourLanding = ({
  step,
  excerpt,
}: {
  readonly step: TourStep;
  readonly excerpt: TourExcerpt;
}) => (
  <p
    id={TOUR_LANDING}
    data-slot="tour-landing"
    className="scroll-mt-24 flex flex-wrap items-center gap-x-1.5 border-b bg-ai-soft px-3 py-1.5 text-ui text-primary"
  >
    <RouteIcon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="font-semibold">Tour step {step.number}</span>
    <span aria-hidden="true">·</span>
    <span>{linesLabel(excerpt)}</span>
    <span aria-hidden="true">·</span>
    <span className="text-foreground">
      <ModelText text={step.sentence} />
    </span>
  </p>
);
