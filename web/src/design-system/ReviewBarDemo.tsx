import { type ReactNode, useEffect, useState } from "react";
import {
  MODEL_STAGES,
  type ModelOptions,
  mapModelStages,
  type Point,
  PointId,
  type PointState,
  type ReviewerVerdict,
  type ReviewThread,
  type ThreadId,
  type WrittenFinding,
} from "../../../src/domain/review/index.ts";
import {
  fixtureModelOptions,
  lockedModelOptions,
  opencodeModelOptions,
} from "../../dev/fixtures/index.ts";
import {
  ClaudeElement,
  type ClaudeRun,
  type Narrowing,
  WrittenList,
} from "../pages/review/ClaudeElement.tsx";
import { barButtons } from "../pages/review/header-buttons.ts";
import { LayoutSwitch, type TourSwitch } from "../pages/review/LayoutSwitch.tsx";
import type { Layout } from "../pages/review/model.ts";
import { PointStepper } from "../pages/review/PointStepper.tsx";
import { type HairlineState, ReviewBar } from "../pages/review/ReviewBar.tsx";
import { SubmitButtons } from "../pages/review/SubmitButtons.tsx";
import { ThreadStepper, threadChip } from "../pages/review/ThreadStepper.tsx";
import { threadSteps } from "../pages/review/thread-steps.ts";
import { Button } from "../ui/button.tsx";
import { DESIGN_RUN, POINTS, PULL_REQUEST, THREADS, useDemoChoice } from "./fixtures.ts";

/** The point card's points and a second finding, so the stepper has more than one to walk. */
const MORE_POINTS: readonly Point[] = [
  ...POINTS.slice(0, 1),
  {
    id: PointId.parse("f2"),
    title: "Gives up after the fifth attempt without saying why",
    explanation: "",
    path: "src/http/retry.ts",
    lines: null,
    hunkIds: [],
    type: "contract",
    severity: "minor",
    suggestion: null,
    mismatch: null,
  },
  ...POINTS.slice(1),
];

/** Findings as the findings pass has written them so far, one of each severity. */
const WRITTEN: readonly WrittenFinding[] = [
  { title: "Retries a charge after it succeeded", type: "logic", severity: "blocking" },
  {
    title: "Gives up after the fifth attempt without saying why",
    type: "contract",
    severity: "major",
  },
  { title: "Logs the whole request at debug level", type: "logic", severity: "minor" },
];

/** The PR's threads in the page's order: two open, one resolved, across two files. */
const PR_THREADS: readonly ReviewThread[] = [
  { ...THREADS.open, id: "PRRT_open" },
  { ...THREADS.resolved, id: "PRRT_resolved", line: 24, originalLine: 24 },
  { ...THREADS.grouped, id: "PRRT_grouped", path: "src/http/client.ts", line: 8, originalLine: 8 },
];

const RAN: ClaudeRun = {
  ...DESIGN_RUN,
  stages: mapModelStages(DESIGN_RUN.stages, () => "done" as const),
};

/**
 * The review bar on made-up data, with a pager that steps: Previous, Next, the list and the
 * threads' chip work, and the position and title follow.
 */
const BarDemo = ({
  label,
  run = RAN,
  points = MORE_POINTS,
  start = null,
  narrowedAt = null,
  dismissed = [],
  running = false,
  models = fixtureModelOptions,
  hairline = null,
  stuck = false,
  verdict = null,
  threads = [],
  startThread = null,
  pending = 0,
  isAuthor = false,
  stale = false,
  tour,
  written = [],
}: {
  readonly label: string;
  readonly run?: ClaudeRun;
  readonly points?: readonly Point[];
  readonly start?: PointId | null;
  readonly narrowedAt?: Narrowing | null;
  readonly dismissed?: readonly string[];
  readonly running?: boolean;
  /** What the reviewer can choose: Claude Code signed in unless given. */
  readonly models?: ModelOptions;
  readonly hairline?: HairlineState | null;
  readonly stuck?: boolean;
  /** The reviewer's verdict on the host, after a review submitted from the page. */
  readonly verdict?: ReviewerVerdict | null;
  /** The PR's threads, in the page's order. */
  readonly threads?: readonly ReviewThread[];
  readonly startThread?: ThreadId | null;
  /** Line comments waiting for the review. */
  readonly pending?: number;
  readonly isAuthor?: boolean;
  /** The PR has new commits since the analysis. */
  readonly stale?: boolean;
  /** With the layout switch, and its Tour button in this state. */
  readonly tour?: TourSwitch;
  /** While Claude runs, the findings written so far. */
  readonly written?: readonly WrittenFinding[];
}) => {
  const [current, setCurrent] = useState<PointId | null>(start);
  const [seen, setSeen] = useState<readonly PointId[]>(start === null ? [] : [start]);
  const [layout, setLayout] = useState<Layout>("map");
  const [thread, setThread] = useState<ThreadId | null>(startThread);
  const choice = useDemoChoice(models);
  const [narrowed, setNarrowed] = useState<Narrowing | null>(narrowedAt);
  const unresolved = threadSteps(threads);
  const walkingThreads = (narrowed === "thread" && unresolved.length > 0) || points.length === 0;
  const stateOf = (id: PointId): PointState => (dismissed.includes(id) ? "dismissed" : "open");
  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      {/* The page's root gives the bar its height. */}
      <div className="relative rounded-lg border px-3 [--review-bar-h:3.25rem]">
        <ReviewBar
          layout={
            tour === undefined ? null : (
              <LayoutSwitch
                layout={layout}
                overview
                tour={tour}
                steps={tour === "ready" ? 3 : null}
                onChange={setLayout}
              />
            )
          }
          title={PULL_REQUEST.title}
          stuck={stuck}
          hairline={hairline}
          claude={
            <ClaudeElement
              analysis={run}
              choice={choice}
              running={running}
              written={written}
              starting={false}
              error={null}
              points={points}
              threads={threadChip(threads)}
              narrowed={narrowed}
              onNarrow={(kind) => {
                setNarrowed(kind);
                const [first] = unresolved;
                if (kind === "thread" && thread === null && first !== undefined) {
                  setThread(first.id);
                }
              }}
              onRun={() => {}}
              reanalyze={stale ? { starting: false, onReanalyze: () => {} } : null}
              filesChanged={7}
            >
              {!walkingThreads ? (
                <PointStepper
                  points={points}
                  type={narrowed === "thread" ? null : narrowed}
                  onType={setNarrowed}
                  current={current}
                  stateOf={stateOf}
                  onGo={(id) => {
                    const point = points.find((one) => one.id === id);
                    // Going to a finding of another type lets go of the filter.
                    setNarrowed((type) => (type === point?.type ? type : null));
                    setCurrent(id);
                    setSeen((ids) => (ids.includes(id) ? ids : [...ids, id]));
                  }}
                />
              ) : (
                unresolved.length > 0 && (
                  <ThreadStepper ordered={threads} current={thread} onGo={setThread} />
                )
              )}
            </ClaudeElement>
          }
          tools={null}
          publish={
            <Verdicts
              run={run}
              running={running}
              pending={pending}
              isAuthor={isAuthor}
              stale={stale}
              verdict={verdict}
              unseen={points.some(
                (point) => !seen.includes(point.id) && stateOf(point.id) === "open",
              )}
            />
          }
        />
      </div>
    </div>
  );
};

/** Approve and Submit review, filled as the page fills them. */
const Verdicts = ({
  run,
  running,
  pending,
  isAuthor,
  stale,
  verdict,
  unseen,
}: {
  readonly run: ClaudeRun;
  readonly running: boolean;
  readonly pending: number;
  readonly isAuthor: boolean;
  readonly stale: boolean;
  readonly verdict: ReviewerVerdict | null;
  readonly unseen: boolean;
}) => (
  <SubmitButtons
    buttons={barButtons({
      aiDone: MODEL_STAGES.every((stage) => run.stages[stage] === "done"),
      running,
      pending,
      isAuthor,
      stale,
      verdict,
      unseen,
    })}
    onApprove={() => undefined}
    onRevoke={() => undefined}
    onSubmit={() => undefined}
  />
);

/** The bar under the header in each state a reviewer sees it in, and the stepper's. */
/** How long the replayed tour is written for before it arrives. */
const WRITING_MS = 1500;

/** The tour arriving while Claude writes its findings, at rest until it's replayed. */
const TourArrivalDemo = () => {
  const [tour, setTour] = useState<TourSwitch>("ready");
  const [plays, setPlays] = useState(0);
  useEffect(() => {
    if (plays === 0) return;
    const timer = window.setTimeout(() => setTour("ready"), WRITING_MS);
    return () => window.clearTimeout(timer);
  }, [plays]);
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="w-full">
        <BarDemo
          label="The tour arrives while Claude writes its findings: the spinner settles into the route, the count comes in, the AI's tint crosses the button and pulses out, once"
          run={{
            ...DESIGN_RUN,
            stages: { ...DESIGN_RUN.stages, steps: tour === "ready" ? "done" : "running" },
          }}
          points={[]}
          running
          hairline="running"
          tour={tour}
        />
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={tour === "writing"}
        onClick={() => {
          setTour("writing");
          setPlays((count) => count + 1);
        }}
      >
        Replay the arrival
      </Button>
    </div>
  );
};

export const ReviewBarStates = (): ReactNode => (
  <div className="flex flex-col gap-4">
    <BarDemo
      label="Before Claude runs: hover or focus the button for the model and who pays; the arrow opens the choice"
      run={DESIGN_RUN}
      points={[]}
    />
    <BarDemo
      label="No model can run: the button is disabled, and says why on hover or focus; the arrow still lists every option"
      run={DESIGN_RUN}
      points={[]}
      models={lockedModelOptions}
    />
    <BarDemo
      label="With opencode: each provider behind it is a group, and a long one shows the chosen and default models, with a field to filter for the rest"
      run={DESIGN_RUN}
      points={[]}
      models={opencodeModelOptions}
    />
    <BarDemo
      label="Claude couldn't finish: Try again, in the tint with its primary border, beside Approve"
      run={{
        ...DESIGN_RUN,
        stages: { ...DESIGN_RUN.stages, intent: "failed" },
        modelError: {
          stage: "intent",
          code: "model-error",
          message: "Your Claude plan's usage limit is reached. It resets at 18:00.",
        },
      }}
      points={[]}
    />
    <BarDemo
      label="While Claude reads, the hairline on the bar's edge"
      run={DESIGN_RUN}
      points={[]}
      running
      hairline="running"
    />
    <BarDemo
      label="While Claude writes its findings: how many so far, which opens them as written"
      run={DESIGN_RUN}
      points={[]}
      running
      hairline="running"
      written={WRITTEN}
    />
    <div className="flex flex-col gap-1">
      <span className="text-caption text-muted-foreground">
        What it opens: the findings as Claude wrote them, as text, with nothing to go to
      </span>
      <div className="max-w-xl rounded-xl bg-popover p-2.5 text-ui text-popover-foreground ring-1 ring-foreground/10">
        <WrittenList findings={WRITTEN} family="Claude" />
      </div>
    </div>
    <BarDemo label="Before the first step: the count, how many of each severity, and Start, in the finding's amber; Approve in outline until every finding is gone to" />
    <BarDemo
      label="Findings of one severity: it's said in the count"
      points={MORE_POINTS.flatMap((point) =>
        point.severity === null ? [] : [{ ...point, severity: "major" as const }],
      )}
    />
    <BarDemo label="Mid-list" start={PointId.parse("f2")} />
    <BarDemo
      label="A type picked in the list, narrowing the pager to it"
      narrowedAt="contract"
      start={PointId.parse("f2")}
    />
    <BarDemo label="On a dismissed finding" start={PointId.parse("f2")} dismissed={["f2"]} />
    <BarDemo
      label="One finding, gone to: Approve is filled"
      points={POINTS.slice(0, 1)}
      start={PointId.parse("f1")}
    />
    <BarDemo
      label="What's missing, and why"
      run={{
        ...RAN,
        stages: { ...RAN.stages, findings: "failed" },
        modelError: {
          stage: "findings",
          code: "model-error",
          message: "Your Claude plan's usage limit is reached. It resets at 18:00.",
        },
      }}
      points={POINTS.slice(0, 1)}
    />
    <BarDemo label="Nothing to raise" points={[]} />
    <BarDemo
      label="Threads before Claude runs: the pager goes round the unresolved ones, in the page's order"
      run={DESIGN_RUN}
      points={[]}
      threads={PR_THREADS}
    />
    <BarDemo
      label="On a thread: who started it and their first line, which goes back to it"
      run={DESIGN_RUN}
      points={[]}
      threads={PR_THREADS}
      startThread="PRRT_grouped"
    />
    <BarDemo
      label="While Claude reads, the threads are still a step away"
      run={DESIGN_RUN}
      points={[]}
      running
      hairline="running"
      threads={PR_THREADS}
      startThread="PRRT_open"
    />
    <BarDemo
      label="After Claude's findings: the threads' chip has the pager walk them"
      threads={PR_THREADS}
      narrowedAt="thread"
      startThread="PRRT_open"
    />
    <BarDemo
      label="Comments pending: Submit review is the filled button, with their count, and approving is in its menu"
      start={PointId.parse("f1")}
      pending={2}
    />
    <BarDemo
      label="New commits since the analysis: Re-analyze, and Approve in outline"
      start={PointId.parse("f1")}
      stale
    />
    <BarDemo
      label="The reviewer's own PR: Approve is disabled, and says why"
      start={PointId.parse("f1")}
      isAuthor
    />
    <BarDemo
      label="The layouts, without a tour: no run asked for one, or it couldn't be written"
      tour={null}
      start={PointId.parse("f1")}
    />
    <BarDemo
      label="The tour is still being written, from the run's start: its button keeps its place, in the tint with its primary border, disabled, and says why on hover or focus, as Re-run does"
      run={{ ...RAN, stages: { ...RAN.stages, steps: "running" } }}
      tour="writing"
      start={PointId.parse("f1")}
    />
    <TourArrivalDemo />
    <BarDemo
      label="The tour has arrived: Tour, in the AI's tint with its count of steps, is a click away"
      run={{ ...RAN, stages: { ...RAN.stages, steps: "done" } }}
      tour="ready"
      start={PointId.parse("f1")}
    />
    <BarDemo
      label="Stuck to the top: the PR's title after the pager, with room kept for it from 1280px"
      stuck
      start={PointId.parse("f1")}
    />
    <BarDemo
      label="Approved: Revoke approval alone until a comment waits"
      verdict="approved"
      start={PointId.parse("f1")}
    />
    <BarDemo
      label="Approved with a new comment: Submit review comes back beside Revoke"
      verdict="approved"
      pending={1}
      start={PointId.parse("f1")}
    />
  </div>
);
