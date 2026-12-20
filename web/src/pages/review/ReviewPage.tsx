import { FolderTreeIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AnalysisView } from "../../../../contracts/index.ts";
import {
  type Hunk,
  type HunkId,
  hunkIdOf,
  type PartId,
  partHunk,
  type UnchangedCallers,
} from "../../../../src/domain/diff/index.ts";
import {
  type Analysis,
  type AnalysisId,
  DEFAULT_FINDINGS_EFFORT,
  type FixLines,
  type HostKind,
  type HunkComment,
  hasModelRun,
  MODEL_STAGES,
  modelFamily,
  modelRunnable,
  type Point,
  PointId,
  type PointState,
  PublicationId,
  type PublicationVerdict,
  type PullRequestStatus,
  pointsOf,
  pullRequestUrl,
  type ReviewerVerdict,
  type ReviewThread,
  reviewInProgress,
  type ThreadId,
  type WrittenFinding,
} from "../../../../src/domain/review/index.ts";
import { errorMessage, useAnalysisView, useApi, useMutation, useStatus } from "../../api/index.ts";
import { Link } from "../../app/Link.tsx";
import { navigate, reviewPath } from "../../app/router.ts";
import { DiffViewProvider, useDiffViewChoice } from "../../lib/diff-view.ts";
import { holdInView } from "../../lib/held-scroll.ts";
import { useShortcuts } from "../../lib/keymap.ts";
import { usePageFlags } from "../../lib/page-flags.tsx";
import { pointTone } from "../../lib/status.ts";
import { cn } from "../../lib/utils.ts";
import {
  CallPeek,
  CODE_INSET,
  commentPlace,
  createCallPeekHandle,
  DANGER,
  DiffSkeleton,
  FileTree,
  FORMATS,
  type HostComments,
  HunkCard,
  type LineComment,
  type LinePlace,
  languageOf,
  lineRef,
  PINNED,
  type PointLine,
  RefChip,
  ReviewThreadView,
  SelectionComment,
  TreeSkeleton,
  threadPlace,
  WARNING,
} from "../../review/index.ts";
import { Button } from "../../ui/button.tsx";
import { Skeleton } from "../../ui/skeleton.tsx";
import type { RuleFields } from "../preferences/PreferenceForm.tsx";
import { scopeOptions, scopePath } from "../preferences/rule.tsx";
import { failureReason } from "../preferences/view.ts";
import { ClaudeElement, type Narrowing, RerunButton, stillEnding } from "./ClaudeElement.tsx";
import { callMarks } from "./calls.tsx";
import { DataFlow } from "./DataFlow.tsx";
import { Dialog } from "./Dialog.tsx";
import { DiffViewSwitch } from "./DiffViewSwitch.tsx";
import { DisplacedDrafts } from "./DisplacedDrafts.tsx";
import { dataFlowOf, noDataFlowOf, noDataFlowText } from "./data-flow.ts";
import { unposted, useDrafts } from "./drafts.ts";
import { Facts, FixMark } from "./FixMark.tsx";
import { FlowBowTie } from "./FlowBowTie.tsx";
import { FlowLanes } from "./FlowLanes.tsx";
import { FlowRows } from "./FlowRows.tsx";
import { flowPaths } from "./flow-paths.ts";
import { GoneHunks, goneAnchor } from "./GoneHunks.tsx";
import { DraftGuardrail } from "./Guardrail.tsx";
import { type HunkDeps, hunkAnchor, type SincePart } from "./HunkView.tsx";
import { barButtons, submittedLabel, verdictAfter } from "./header-buttons.ts";
import { IntentLine } from "./IntentLine.tsx";
import { IntentPanel } from "./IntentPanel.tsx";
import { LayoutSwitch, type TourSwitch } from "./LayoutSwitch.tsx";
import { withCitations } from "./LineHistory.tsx";
import { fileAnchor, MapLayout, MECHANICAL_ANCHOR, type ScrollRequest } from "./MapLayout.tsx";
import { ModelCalls } from "./ModelCalls.tsx";
import {
  changeTotals,
  commentedPoints,
  commentsInParts,
  FINDINGS_EFFORTS,
  type Layout,
  mapFiles,
  OVERVIEW_FORMS,
  openedOn,
  parseFindingsEffort,
  parseOverviewForm,
  partIndex,
  pointPlaces,
  trailingProofs,
} from "./model.ts";
import { useModelChoice } from "./model-choice.ts";
import { Overview } from "./Overview.tsx";
import { fileOverview, type OverviewNode } from "./overview.ts";
import {
  FindingCard,
  type PointActions,
  type PointConversation,
  PointFold,
  PointMention,
  pointAnchor,
} from "./PointCard.tsx";
import { PointStepper } from "./PointStepper.tsx";
import { CODE_STAGES, ProgressStrip, stageName } from "./ProgressStrip.tsx";
import { PublishDialog } from "./PublishDialog.tsx";
import { Rail, useRailWidth } from "./Rail.tsx";
import { RemoveModelRun } from "./RemoveModelRun.tsx";
import { RepositoryStatus } from "./RepositoryStatus.tsx";
import { RerunModel } from "./RerunModel.tsx";
import { ReviewBar } from "./ReviewBar.tsx";
import { ReviewHeader } from "./ReviewHeader.tsx";
import { SinceSwitch } from "./SinceSwitch.tsx";
import { StatedIntent } from "./StatedIntent.tsx";
import { SubmitButtons } from "./SubmitButtons.tsx";
import {
  firstWords,
  groupCounts,
  keepPlace,
  type ReviewView,
  sinceClasses,
  sinceCount,
  sinceHunks,
  threadHunks,
  viewGroups,
  yourThreads,
} from "./since.ts";
import { parseBoolean, readSession, useStoredState, writeSession } from "./storage.ts";
import { ThreadStepper, threadChip } from "./ThreadStepper.tsx";
import { threadOrder, threadSteps } from "./thread-steps.ts";
import { coveredLines, placeKey, placeThreads, threadAnchor } from "./threads.ts";
import { noTourOf, type TourExcerpt, type TourStep, tourOf } from "./tour.ts";
import { TOUR_LANDING, TourLanding, Understand } from "./Understand.tsx";
import { UsageFooter } from "./UsageFooter.tsx";
import { useClarifications } from "./useClarifications.ts";
import { useFileInView } from "./useFileInView.ts";
import { useFixChecks } from "./useFixChecks.ts";
import { useHarness } from "./useHarness.ts";
import { useLanding } from "./useLanding.ts";
import { cameFrom, type Untouched, useLayout, watchUntouched } from "./useLayout.ts";
import { useMarksHeld } from "./useMarksHeld.ts";
import { usePoints } from "./usePoints.ts";
import { usePullRequestStatus } from "./usePullRequestStatus.ts";
import { partInView, useReviewView, useSinceLastReview } from "./useSinceLastReview.ts";
import { useThreads } from "./useThreads.ts";

const NO_COMMENTS: readonly HunkComment[] = [];
const NO_POINT_IDS: readonly PointId[] = [];
const parsePointIds = (stored: unknown): readonly PointId[] | undefined =>
  PointId.array().safeParse(stored).data;

/**
 * Where the reviewer asked for Claude's review on this page, so the tour can open by itself when
 * it arrives on a page nothing was done on since. A Re-run starts the page afresh, so it's kept
 * above that.
 */
interface AskedHere {
  /** The reviewer asked for a run now. */
  readonly ask: () => void;
  /** They asked on this page for this analysis, and haven't touched it since. */
  readonly untouched: () => boolean;
  readonly forget: () => void;
}

export const ReviewPage = ({ analysisId }: { readonly analysisId: AnalysisId }) => {
  // A retry, or a re-analysis of an unchanged PR, runs again under the same ID. A new run starts
  // the page afresh, so it follows the new run's events; one whose view is in hand starts from it.
  const [run, setRun] = useState<{ readonly count: number; readonly seed: AnalysisView | null }>({
    count: 0,
    seed: null,
  });
  const restart = useCallback(
    (seed: AnalysisView | null = null) => setRun(({ count }) => ({ count: count + 1, seed })),
    [],
  );
  const watch = useRef<{ readonly id: AnalysisId; readonly page: Untouched } | null>(null);
  const asked = useMemo(
    (): AskedHere => ({
      ask: () => {
        watch.current?.page.stop();
        watch.current = { id: analysisId, page: watchUntouched() };
      },
      untouched: () => watch.current?.id === analysisId && watch.current.page.untouched(),
      forget: () => {
        watch.current?.page.stop();
        watch.current = null;
      },
    }),
    [analysisId],
  );
  useEffect(() => () => watch.current?.page.stop(), []);
  return (
    <ReviewLoader
      key={`${analysisId}/${run.count}`}
      analysisId={analysisId}
      seed={run.seed}
      restart={restart}
      asked={asked}
    />
  );
};

const ReviewLoader = ({
  analysisId,
  seed,
  restart,
  asked,
}: {
  readonly analysisId: AnalysisId;
  readonly seed: AnalysisView | null;
  readonly restart: (seed?: AnalysisView | null) => void;
  readonly asked: AskedHere;
}) => {
  const { view, error, refetch, follow, progress } = useAnalysisView(analysisId, seed);
  if (view === null) {
    if (error?.code === "not-found") {
      return (
        <div className="mx-auto flex max-w-2xl flex-col gap-3 py-12">
          <h1 className="text-title font-semibold tracking-[-0.01em]">Analysis not found</h1>
          <p className="text-body">{errorMessage(error)}</p>
          <p>
            <Link to="/">Pick a pull request to review</Link>
          </p>
        </div>
      );
    }
    if (error !== null) {
      return (
        <div className="mx-auto flex max-w-2xl flex-col items-start gap-3 py-12">
          <p className={DANGER} role="alert">
            Couldn't load the analysis. {errorMessage(error)}
          </p>
          <Button variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      );
    }
    return <ReviewSkeleton />;
  }
  return (
    <Review
      view={view}
      refetch={refetch}
      follow={follow}
      restart={restart}
      written={progress}
      asked={asked}
    />
  );
};

const ReviewSkeleton = () => {
  const rail = useRailWidth();
  return (
    <div
      className="mx-auto flex max-w-[1600px] flex-col gap-4"
      role="status"
      aria-busy="true"
      aria-label="Loading the analysis"
    >
      <Skeleton className="h-7 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <div className={MAP_GRID} style={rail.style}>
        <TreeSkeleton />
        <DiffSkeleton />
      </div>
    </div>
  );
};

/** The map's two columns: the rail beside the code, or only the code at 1024px or less. */
const MAP_GRID = "grid items-start gap-5 lg:grid-cols-[var(--rail-w)_minmax(0,1fr)]";

const NO_POINTS: readonly Point[] = [];

/** What the code was opened from: the overview on a node, or the tour on a step. */
type ReturnTo =
  | { readonly kind: "overview"; readonly node: string | null }
  | { readonly kind: "tour"; readonly step: number };

const NO_UNCHANGED: readonly UnchangedCallers[] = [];
const NONE_WRITTEN: readonly WrittenFinding[] = [];

/** The steps pass has ended: the tour, the data flow or why there's none are this run's. */
const tourEnded = (analysis: Analysis): boolean =>
  analysis.stages.steps === "done" || analysis.stages.steps === "failed";

/**
 * The analysis the page shows: the live one, except while Claude's review runs, when it stays as it
 * was before, so nothing in the code moves until everything that will land has arrived. The tour
 * is the exception: once its pass has ended, its fields are the live ones, so it's read while the
 * findings are written.
 */
const useSettled = (live: Analysis, running: boolean): Analysis => {
  const [held, setHeld] = useState(live);
  if (!running && held !== live) setHeld(live);
  // The live analysis the tour was taken from, kept until its steps stage changes again: every
  // event brings a new object, and a new one each time would draw the page again.
  const [tour, setTour] = useState<Analysis | null>(null);
  if (!running && tour !== null) setTour(null);
  if (running && tourEnded(live) && tour?.stages.steps !== live.stages.steps) setTour(live);
  const settled = useMemo(
    (): Analysis =>
      tour === null
        ? held
        : {
            ...held,
            steps: tour.steps,
            dataFlow: tour.dataFlow,
            stepsError: tour.stepsError,
            // The data flow's byline names the model that wrote it.
            modelOption: tour.modelOption,
            stages: { ...held.stages, steps: tour.stages.steps },
          },
    [held, tour],
  );
  return running ? settled : live;
};

/**
 * The "side:line" of the last of a point's lines a part shows, which its card goes under, and
 * how many rows from its first line down to it.
 */
const lastLineShown = (point: Point, hunk: Hunk): { key: string; rows: number } | null => {
  const { lines } = point;
  if (lines === null) return null;
  let first: number | null = null;
  let last: { line: number; at: number } | null = null;
  for (const [at, one] of hunk.lines.entries()) {
    const place = commentPlace(one);
    if (place === null || place.side !== lines.side) continue;
    if (place.line < lines.startLine || place.line > lines.line) continue;
    first ??= at;
    if (last === null || place.line > last.line) last = { line: place.line, at };
  }
  return first === null || last === null
    ? null
    : { key: `${lines.side}:${last.line}`, rows: last.at - first + 1 };
};

/**
 * What each host makes of a comment. Both are offered every format until a comment posted to a
 * Bitbucket PR shows which it renders as its raw characters (stage 88's open issue). Bitbucket
 * anchors a comment on one line, so a range's goes on its last, where a suggestion would replace
 * that line alone.
 */
const HOST_COMMENTS: Readonly<Record<HostKind, HostComments>> = {
  github: { formats: FORMATS },
  bitbucket: {
    formats: FORMATS,
    rangeNote: "Bitbucket can't anchor a range, so the comment goes on the last line.",
    rangeSuggestionOff: "On Bitbucket, a suggestion on a range would replace only its last line.",
  },
};

// A number per analysis object, so a hunk's signature changes when the analysis does.
const epochs = new WeakMap<object, number>();
let lastEpoch = 0;
const epochOf = (analysis: object): number => {
  const known = epochs.get(analysis);
  if (known !== undefined) return known;
  lastEpoch += 1;
  epochs.set(analysis, lastEpoch);
  return lastEpoch;
};

const Review = ({
  view,
  refetch,
  follow,
  restart,
  written,
  asked,
}: {
  readonly view: AnalysisView;
  readonly refetch: () => Promise<void>;
  readonly follow: () => void;
  readonly restart: (seed?: AnalysisView | null) => void;
  /** The findings the findings pass has written so far, as the model wrote them. */
  readonly written: readonly WrittenFinding[];
  readonly asked: AskedHere;
}) => {
  const { client } = useApi();
  const { status } = useStatus();
  const modelChoice = useModelChoice(status?.model ?? null);
  const { analysis: live, publication } = view;
  const analysisId = live.id;
  const complete = live.status === "complete";
  // Claude's review, running on the complete analysis since the reviewer asked for it. Its tour
  // and its guardrail call can end after it, without landing it again.
  const modelRunning = reviewInProgress(live);
  // The code, the tree and the receipt stay as they were until Claude's run ends; only the
  // header and, once written, the tour follow it.
  // A guardrail call's marks, after the landing, don't move the code being read either.
  const analysis = useMarksHeld(useSettled(live, modelRunning));
  const runModel = useMutation(client.runModel);
  const readOnly = publication !== null || !complete;
  const hostComments = HOST_COMMENTS[analysis.key.ref.repo.host];

  const index = useMemo(() => partIndex(analysis), [analysis]);
  const allFiles = useMemo(() => mapFiles(analysis, index), [analysis, index]);
  // What the PR changed since the reviewer's last review, and whether the Code layout shows only that.
  const since = useSinceLastReview(analysisId, analysis.stages.prep === "done");
  const [viewChoice, setViewChoice] = useReviewView();
  const delta = since.delta ?? null;
  // The host's conversation on the code, read live, beside the analysis.
  const threads = useThreads(analysisId, analysis.stages.prep === "done");
  // Placed on every file, so a thread on a hunk a view leaves out isn't one on no file.
  const placement = useMemo(
    () => placeThreads(threads.list?.threads ?? null, allFiles, index),
    [threads.list, allFiles, index],
  );
  // The threads the reviewer started before their last review, which Since your review lists.
  const yours = useMemo(
    () =>
      delta === null
        ? []
        : yourThreads(threads.list?.threads ?? [], view.currentUserId, delta.lastReview.at),
    [delta, threads.list, view.currentUserId],
  );
  const shown = useMemo(
    () =>
      viewChoice === "since" && delta !== null
        ? sinceHunks(delta, threadHunks(yours, placement, allFiles, index))
        : null,
    [viewChoice, delta, yours, placement, allFiles, index],
  );
  const classes = useMemo(() => (delta === null ? null : sinceClasses(delta)), [delta]);
  // Asked the first time Since your review is shown, which starts the check on the server.
  const fixChecks = useFixChecks(analysisId, shown !== null);
  // The addressed threads the reviewer opened, which stay open whatever lands or redraws.
  const [unfolded, setUnfolded] = useState<ReadonlySet<ThreadId>>(new Set());
  // The changed hunks the reviewer reads against the base rather than their last review.
  const [againstBase, setAgainstBase] = useState<ReadonlySet<HunkId>>(new Set());
  const sinceOf = useCallback(
    (id: PartId): SincePart | null => {
      if (shown === null || classes === null) return null;
      const hunkId = hunkIdOf(id);
      const known = classes.get(hunkId);
      if (known === undefined || known.class === "new") return null;
      const first = index.partsOf(hunkId)[0] === id;
      if (known.class === "seen") return { kind: "seen", first };
      return {
        kind: "changed",
        first,
        against: againstBase.has(hunkId) ? "base" : "review",
        interdiff: known.interdiff ?? [],
        onAgainst: (against) =>
          setAgainstBase((previous) => {
            const next = new Set(previous);
            if (against === "base") next.add(hunkId);
            else next.delete(hunkId);
            return next;
          }),
      };
    },
    [shown, classes, index, againstBase],
  );
  // The view's files: all of them, or the parts of the hunks Since your review shows.
  const files = useMemo(
    () => (shown === null ? allFiles : viewGroups(allFiles, shown, index)),
    [allFiles, shown, index],
  );
  const order = useMemo(() => files.flatMap((group) => group.partIds), [files]);
  const allTrailing = useMemo(() => trailingProofs(analysis, index), [analysis, index]);
  const trailing = useMemo(
    () =>
      shown === null
        ? allTrailing
        : allTrailing.filter((proof) => proof.hunkId !== null && shown.has(proof.hunkId)),
    [allTrailing, shown],
  );
  // On until the reviewer turns it off: off, a run asks for no tour and there's no Tour layout.
  const [tourOn, setTourOn] = useStoredState("tour", true, parseBoolean);
  // Off until the reviewer turns it on: off, there's no Overview layout and its form isn't asked for.
  const [overviewOn, setOverviewOn] = useStoredState("overview", false, parseBoolean);
  const diffChoice = useDiffViewChoice();
  const diffView = diffChoice.shown;
  // What a run started here asks of its findings pass; a run already on the page keeps its own.
  const [findingsEffort, setFindingsEffort] = useStoredState(
    "findings-effort",
    DEFAULT_FINDINGS_EFFORT,
    parseFindingsEffort,
  );
  const points = useMemo(() => pointsOf(analysis), [analysis]);
  const pointIds = useMemo(() => points.map((point) => point.id), [points]);
  const pointStates = usePoints(analysisId, view.pointReviews);
  const clarifications = useClarifications(analysisId, view.clarifications, refetch);
  // A point a preference says not to flag is folded where its card would be until the reviewer
  // shows it or has acted on it: it's no step, counts in no chip and marks no line.
  const [shownLeftOut, setShownLeftOut] = useState<ReadonlySet<PointId>>(new Set());
  const { stateOf } = pointStates;
  const folded = useMemo(
    () =>
      new Set(
        points
          .filter(
            (point) =>
              point.guidance?.effect === "left-out" &&
              stateOf(point.id) === "open" &&
              !shownLeftOut.has(point.id),
          )
          .map((point) => point.id),
      ),
    [points, stateOf, shownLeftOut],
  );
  // Since your review shows Claude's points on the hunks it shows, and those on none.
  const viewPoints = useMemo(
    () =>
      shown === null
        ? points
        : points.filter(
            (point) => point.hunkIds.length === 0 || point.hunkIds.some((id) => shown.has(id)),
          ),
    [points, shown],
  );
  /** The points the stepper walks and the chips count. */
  const walked = useMemo(
    () => viewPoints.filter((point) => !folded.has(point.id)),
    [viewPoints, folded],
  );
  const showLeftOut = useCallback(
    (id: PointId) => setShownLeftOut((previous) => new Set(previous).add(id)),
    [],
  );
  const family = modelFamily(live.modelOption ?? modelChoice.chosen);
  const landing = useLanding(modelRunning, pointIds, family);
  const places = useMemo(() => pointPlaces(viewPoints, order, index), [viewPoints, order, index]);
  // Where each point goes on its part: under the last of its lines the part shows. A point whose
  // lines the part doesn't show goes under its header.
  const cardPlaces = useMemo(() => {
    const underLine = new Map<PartId, Map<string, Point[]>>();
    const underHeader = new Map<PartId, Point[]>();
    const rowsAbove = new Map<PointId, number>();
    for (const [partId, placed] of places.cards) {
      const part = index.parts.get(partId);
      for (const point of placed) {
        const last = part === undefined ? null : lastLineShown(point, part.hunk);
        if (last === null) {
          underHeader.set(partId, [...(underHeader.get(partId) ?? []), point]);
        } else {
          const lines = underLine.get(partId) ?? new Map<string, Point[]>();
          lines.set(last.key, [...(lines.get(last.key) ?? []), point]);
          underLine.set(partId, lines);
          rowsAbove.set(point.id, last.rows);
        }
      }
    }
    return { underLine, underHeader, rowsAbove };
  }, [places, index]);
  // Points that share a fold land with its first: the fold is what's measured and unfolds.
  const foldOf = useMemo(() => {
    const first = new Map<PointId, PointId>();
    const share = (together: readonly Point[]) => {
      const [lead] = together;
      for (const point of together) if (lead !== undefined) first.set(point.id, lead.id);
    };
    for (const lines of cardPlaces.underLine.values())
      for (const here of lines.values()) share(here);
    for (const [partId, here] of cardPlaces.underHeader) {
      share([...here, ...(places.mentions.get(partId) ?? NO_POINTS)]);
    }
    for (const [partId, mentions] of places.mentions) {
      if (!cardPlaces.underHeader.has(partId)) share(mentions);
    }
    share(places.unplaced);
    return first;
  }, [cardPlaces, places]);
  const { inView } = landing;
  const landingAt = useCallback(
    (id: PointId): number | undefined => inView.get(foldOf.get(id) ?? id),
    [inView, foldOf],
  );
  // Each file's findings, for the tree's marks.
  const findingsByFile = useMemo(() => {
    const byPath = new Map<string, number>();
    for (const [partId, placed] of places.cards) {
      const path = index.parts.get(partId)?.file.path;
      if (path === undefined) continue;
      const counted = placed.filter((point) => !folded.has(point.id)).length;
      if (counted > 0) byPath.set(path, (byPath.get(path) ?? 0) + counted);
    }
    return byPath;
  }, [places, index, folded]);
  const treeFiles = useMemo(
    () =>
      files.map((group) => {
        const { file } = group;
        // The tree counts what the view shows.
        const counts = shown === null ? file : groupCounts(group, index);
        return {
          path: file.path,
          status: file.status,
          oldPath: file.oldPath,
          additions: counts.additions,
          deletions: counts.deletions,
          findings: findingsByFile.get(file.path) ?? 0,
        };
      }),
    [files, findingsByFile, shown, index],
  );
  // Directories the reviewer opened in the overview, to see their files.
  const [expandedGroups, setExpandedGroups] = useState<readonly string[]>([]);
  const overview = useMemo(
    () => fileOverview(analysis, new Set(expandedGroups)),
    [analysis, expandedGroups],
  );
  // With the Tour switch on and a tour, the Tour layout is Understand. The tour is drawn from the
  // analysis shown; whether it's being written, from the live one. While the review runs it has no
  // points: those on show are none, or the last run's, which aren't this tour's.
  const noTour = tourOn ? noTourOf(live) : null;
  const tour = useMemo(
    () => (tourOn ? tourOf(analysis, modelRunning ? NO_POINTS : points) : null),
    [tourOn, analysis, modelRunning, points],
  );

  const tourReady = tourOn && noTour === null && tour !== null;
  // From the run's start, the tour's button keeps its place while the tour is written, and for the
  // render its arrival is held in.
  const tourSwitch: TourSwitch = tourReady
    ? "ready"
    : tourOn && (noTour?.kind === "writing" || (noTour === null && tour === null))
      ? "writing"
      : null;
  const [layout, setLayout] = useLayout(tourReady, overviewOn);
  // Since your review's place in the bar, in the Code layout: kept from the first render when there
  // could be a last review to read, and given back when the delta answers none.
  const sinceSwitch =
    layout === "map" &&
    (delta !== null ||
      (since.delta === undefined && (view.otherAnalyses.length > 0 || publication !== null)));
  // The overview as its directories, or as one of the previews of the pull request's flow paths.
  const [overviewForm, setOverviewForm] = useStoredState(
    "overview-form",
    "data-flow",
    parseOverviewForm,
  );
  const flow = useMemo(
    () =>
      overviewForm === "directories" || overviewForm === "data-flow" ? null : flowPaths(analysis),
    [overviewForm, analysis],
  );
  // The data flow is drawn from the analysis shown; why there's none, from the live one.
  const dataFlow = useMemo(
    () => (overviewForm === "data-flow" ? dataFlowOf(analysis) : null),
    [overviewForm, analysis],
  );
  const noDataFlow = overviewForm === "data-flow" && dataFlow === null ? noDataFlowOf(live) : null;
  const noDataFlowLine = noDataFlow === null ? null : noDataFlowText(noDataFlow);
  // The steps pass writes the tour and the data flow, so a run asks for it when either would show.
  const explained = tourOn || (overviewOn && overviewForm === "data-flow");
  // The directories the bow tie shows as their files, and the cells the lanes show whole.
  const [flowOpened, setFlowOpened] = useState<ReadonlySet<string>>(new Set());
  const toggleFlow = (key: string) =>
    setFlowOpened((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const understand = layout === "tour";
  const filePaths = useMemo(() => files.map((group) => group.file.path), [files]);
  const fileInView = useFileInView(filePaths, layout === "map" && analysis.stages.prep === "done");
  // At 1024px or less the rail is behind a button.
  const [railOpen, setRailOpen] = useState(false);
  const rail = useRailWidth();
  const unchanged = useMemo(() => {
    const byPart = new Map<PartId, UnchangedCallers[]>();
    for (const one of analysis.unchangedCallers) {
      byPart.set(one.partId, [...(byPart.get(one.partId) ?? []), one]);
    }
    return byPart;
  }, [analysis.unchangedCallers]);
  const unchangedOf = useCallback((id: PartId) => unchanged.get(id) ?? NO_UNCHANGED, [unchanged]);
  // One card for every call on the page, carrying the code of the call under the pointer.
  const [callPeek] = useState(createCallPeekHandle);
  const calls = useMemo(
    () => callMarks(analysis.callSites, index, callPeek),
    [analysis.callSites, index, callPeek],
  );
  const marksOf = useCallback((id: PartId) => calls.get(id), [calls]);
  // The file the overview asks to focus, and the node last focused there.
  const [overviewFocus, setOverviewFocus] = useState<{ key: string; n: number } | null>(null);
  const overviewAt = useRef<string | null>(null);
  // What the code was opened from, for Back to come back to: the overview, on the node to focus
  // there, or the tour, on its step.
  const [returnTo, setReturnTo] = useState<ReturnTo | null>(null);
  const [currentPoint, setCurrentPoint] = useState<PointId | null>(null);
  // The findings the reviewer went to, so Approve isn't the bar's strongest button before then.
  const [seenPoints, setSeenPoints] = useStoredState(
    `seen-points:${analysisId}`,
    NO_POINT_IDS,
    parsePointIds,
  );
  const goneTo = (id: PointId) => {
    setCurrentPoint(id);
    setSeenPoints((seen) => (seen.includes(id) ? seen : [...seen, id]));
  };
  // What the pager walks, when not every finding: a type picked in its list, or the threads.
  const [narrowed, setNarrowed] = useState<Narrowing | null>(null);
  // The thread last gone to.
  const [currentThread, setCurrentThread] = useState<ThreadId | null>(null);
  // A run again may find none of the type the list narrowed the pager to.
  const walkedType =
    narrowed !== "thread" && walked.some((point) => point.type === narrowed) ? narrowed : null;
  // When this page saw Claude's run start, for the time since.
  const [rerunning, setRerunning] = useState(false);
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);
  // The verdict the dialog opens on, while it's open.
  const [submitting, setSubmitting] = useState<PublicationVerdict | null>(null);
  const detailsReturnFocus = useRef(true);
  const [showDetails, setShowDetails] = useState(false);
  const drafts = useDrafts(analysisId, view.otherAnalyses, complete);
  const { hunkComments, setHunkComments } = drafts;
  const [openComment, setOpenComment] = useState<{ partId: PartId; place: LinePlace } | null>(null);
  /**
   * What a point's Comment or Edit changed before opening the box, which Cancel puts back: the
   * draft that was on its lines, if any, and the point's state.
   */
  const raised = useRef<{
    partId: PartId;
    place: LinePlace;
    before: HunkComment | undefined;
    pointId: PointId;
    state: PointState;
  } | null>(null);
  // A comment shows in the part that holds its line.
  const commentsByPart = useMemo(() => commentsInParts(hunkComments, index), [hunkComments, index]);
  const commentsOf = useCallback(
    (id: PartId): readonly HunkComment[] => commentsByPart.get(id) ?? NO_COMMENTS,
    [commentsByPart],
  );
  const writeComment = useCallback(
    (id: PartId, comment: LineComment) =>
      setHunkComments((previous) => {
        const hunkId = hunkIdOf(id);
        const same = (other: HunkComment) =>
          other.hunkId === hunkId && other.side === comment.side && other.line === comment.line;
        const written = { hunkId, ...comment };
        // A draft with nothing in it is removed; a suggestion is something.
        const empty = comment.body === "" && comment.suggestion === undefined;
        if (!previous.some(same)) return empty ? previous : [...previous, written];
        return empty
          ? previous.filter((other) => !same(other))
          : previous.map((other) => (same(other) ? written : other));
      }),
    [setHunkComments],
  );
  const latestComments = useRef(hunkComments);
  latestComments.current = hunkComments;
  const openCommentOn = useCallback(
    (partId: PartId, place: LinePlace | null) => {
      raised.current = null;
      setOpenComment((previous) => {
        if (place === null) return null;
        const hunkId = hunkIdOf(partId);
        const open = previous?.partId === partId ? previous.place : null;
        setHunkComments((comments) => openedOn(comments, hunkId, place, open).comments);
        return { partId, place: openedOn(latestComments.current, hunkId, place, open).place };
      });
    },
    [setHunkComments],
  );

  const { setState: setPointState } = pointStates;
  const cancelComment = useCallback(
    (partId: PartId, place: LinePlace) => {
      const undo = raised.current;
      raised.current = null;
      if (undo === null || undo.partId !== partId || undo.place.side !== place.side) return;
      if (undo.place.line !== place.line) return;
      writeComment(partId, undo.before ?? { ...undo.place, body: "" });
      if (undo.state !== "raised") void setPointState(undo.pointId, undo.state);
    },
    [writeComment, setPointState],
  );

  const prStatus = usePullRequestStatus(analysisId);
  const harness = useHarness(analysisId);
  const { post } = threads;
  const postCommentNow = useCallback(
    (id: PartId, comment: LineComment) => post({ hunkId: hunkIdOf(id), ...comment }),
    [post],
  );
  // A point the reviewer made a comment of folds above it once the comment is on the host.
  const commented = useMemo(
    () =>
      commentedPoints(
        points,
        pointStates.stateOf,
        hunkComments,
        threads.list?.threads ?? null,
        view.currentUserId,
      ),
    [points, pointStates.stateOf, hunkComments, threads.list, view.currentUserId],
  );
  const orderedThreads = useMemo(
    () => threadOrder(placement, files, index),
    [placement, files, index],
  );
  const threadStepCount = threadSteps(orderedThreads).length;
  // The stepper walks the unresolved threads when their chip is pressed, or when Claude has no
  // points; once the last is resolved, the chip goes and the stepper is back on the points.
  const walkingThreads = (narrowed === "thread" && threadStepCount > 0) || walked.length === 0;
  // One thing on the page is the current one: the point or the thread the stepper is on.
  const activePoint = walkingThreads ? null : currentPoint;
  const activeThread = walkingThreads ? currentThread : null;
  const { resolve } = threads;
  const authorId = analysis.pullRequest?.author.id ?? null;
  /** The part a check's lines start on, to go to; null when the page doesn't show them. */
  const partOfLines = (lines: FixLines): PartId | null => {
    for (const [id, { hunk, file }] of index.parts) {
      if (file.path !== lines.path && file.oldPath !== lines.path) continue;
      const on = hunk.lines.some(
        (line) =>
          (lines.side === "new"
            ? line.kind !== "del" && line.newLine
            : line.kind !== "add" && line.oldLine) === lines.startLine,
      );
      if (on) return id;
    }
    return null;
  };
  /**
   * The thread's check on its card: the mark and the facts, and under them the reason. An addressed
   * thread folds until the reviewer opens it, and stays open from then on: a wrong verdict is
   * overruled with one click.
   */
  const fixOf = (thread: ReviewThread) => {
    const fix = fixChecks.byThread.get(thread.id);
    if (fix === undefined) return undefined;
    const { check } = fix;
    return {
      mark: (
        <span className="inline-flex items-center gap-2">
          <FixMark fix={fix} onRetry={() => fixChecks.recheck(thread.id)} />
          <Facts facts={fix.facts} />
        </span>
      ),
      detail:
        check?.state === "done" && check.reason !== null ? (
          <p data-slot="fix-reason" className="pl-8.5 text-caption text-muted-foreground">
            {check.reason}
            {check.lines.map((lines) => {
              const part = partOfLines(lines);
              const ref = `${lines.path.split("/").at(-1)} ${lineRef(lines.side, lines.startLine, lines.line)}`;
              const { gone } = lines;
              // Lines in the place of a gone hunk go to it, as Since your review shows it.
              if (gone !== undefined && delta?.gone.some((hunk) => hunk.id === gone) === true) {
                return (
                  <button
                    key={ref}
                    type="button"
                    className="ml-1.5 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => {
                      if (viewChoice !== "since") setViewChoice("since");
                      scrollTo(goneAnchor(gone));
                    }}
                  >
                    <RefChip>{ref}</RefChip>
                  </button>
                );
              }
              return part === null ? (
                <span key={ref} className="ml-1.5">
                  <RefChip>{ref}</RefChip>
                </span>
              ) : (
                <button
                  key={ref}
                  type="button"
                  className="ml-1.5 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => showHunk(part)}
                >
                  <RefChip>{ref}</RefChip>
                </button>
              );
            })}
          </p>
        ) : null,
      folds: check?.state === "done" && check.verdict === "addressed" && !unfolded.has(thread.id),
      onOpen: () => setUnfolded((opened) => new Set(opened).add(thread.id)),
    };
  };
  const threadView = (thread: ReviewThread, covered: readonly string[] | null) => (
    <ReviewThreadView
      key={thread.id}
      thread={thread}
      authorId={authorId}
      now={Date.now()}
      language={languageOf({ path: thread.path, language: null })}
      covered={covered}
      hostComments={hostComments}
      mediaUrl={(url) => client.attachmentUrl(analysisId, url)}
      onReply={(body) => threads.reply(thread.id, body)}
      onResolve={(resolved) => resolve(thread.id, resolved)}
      current={activeThread === thread.id}
      anchorId={threadAnchor(thread.id)}
      linesAbove={covered?.length ?? 0}
      {...(fixOf(thread) === undefined ? {} : { fix: fixOf(thread) })}
    />
  );
  const threadsAt = (id: PartId, place: LinePlace): ReactNode => {
    const here = placement.onLine.get(id)?.get(placeKey(place));
    if (here === undefined) return null;
    const hunk = index.parts.get(id)?.hunk;
    return here.map((thread) => {
      const start = thread.startLine ?? place.line;
      return threadView(
        thread,
        hunk === undefined ? null : coveredLines(hunk, Math.min(start, place.line), place.line),
      );
    });
  };
  const earlierThreads = (path: string): ReactNode => {
    const earlier = placement.earlier.get(path);
    if (earlier === undefined) return null;
    return earlier.map((thread) => (
      <div key={thread.id} className="flex flex-col gap-1">
        <span className="text-caption text-muted-foreground">
          {thread.outdated
            ? `Was on ${thread.side === "old" ? "old " : ""}line ${thread.originalLine ?? "?"}; the code has changed since`
            : `On ${threadPlace(thread)}, which the diff doesn't show`}
        </span>
        {threadView(thread, null)}
      </div>
    ));
  };
  const openThreads = (path: string) => placement.open.get(path) ?? 0;
  const treeWithThreads = useMemo(
    () => treeFiles.map((file) => ({ ...file, threads: placement.open.get(file.path) ?? 0 })),
    [treeFiles, placement],
  );

  const scrollTo = (id: string) =>
    setScrollRequest((previous) => ({ id, n: (previous?.n ?? 0) + 1 }));
  /** Focuses a file's place in the overview: its directory, its node, or a node it's a badge on. */
  const focusInOverview = (path: string) => {
    if (!overview.placeOf.has(path)) return;
    setOverviewFocus((previous) => ({ key: path, n: (previous?.n ?? 0) + 1 }));
  };
  /** Shows a hunk: scrolls to it in the map, focuses its file in the overview. */
  const showHunk = (id: PartId, inLayout: Layout = layout) => {
    if (inLayout === "overview") {
      const path = index.parts.get(id)?.file.path;
      if (path !== undefined) focusInOverview(path);
      return;
    }
    scrollTo(order.includes(id) ? hunkAnchor(id) : MECHANICAL_ANCHOR);
  };
  const goToPoint = (id: PointId) => {
    const point = points.find((one) => one.id === id);
    const cardPart = places.cardPart.get(id);
    // Going to a point a preference left out shows it.
    if (folded.has(id)) showLeftOut(id);
    // The stepper stays on what was gone to.
    setNarrowed((narrowing) => (narrowing === point?.type ? narrowing : null));
    if (layout === "overview") {
      if (cardPart !== undefined) showHunk(cardPart);
    } else {
      // The tour has no point cards: its points open the map.
      toCode();
      scrollTo(pointAnchor(id));
    }
    goneTo(id);
  };
  // The tour's place across the layouts: the step the map was opened from, which the map marks and
  // Back goes back to, and the step last current, kept per analysis in the tab.
  const [fromStep, setFromStep] = useState<{
    readonly step: TourStep;
    readonly excerpt: TourExcerpt;
  } | null>(null);
  const [landOn, setLandOn] = useState<{
    readonly step: number;
    readonly n: number;
    readonly inPlace?: boolean;
  } | null>(null);
  // Cards above a step's lines take their size after the map scrolled to it: hold it in place.
  const [landingHeld, setLandingHeld] = useState(0);
  useEffect(() => {
    if (landingHeld === 0 || layout !== "map") return;
    return holdInView(TOUR_LANDING, "[aria-label=Changes]");
  }, [landingHeld, layout]);
  const storedStepKey = `tour-step:${analysisId}`;
  const readStoredStep = (): number => {
    const stored = readSession(storedStepKey);
    return typeof stored === "number" ? stored : 0;
  };
  /**
   * To the code from the overview or the tour, on a history entry of its own that Back, Esc and
   * the switch go back from; nothing while the code is shown.
   */
  const toCode = (
    from: ReturnTo = understand
      ? { kind: "tour", step: readStoredStep() }
      : { kind: "overview", node: overviewAt.current },
  ) => {
    if (layout === "map") return;
    setLayout("map", { from: layout });
    setReturnTo(from);
  };
  /** Whether the code was opened from the overview or the tour, which Back goes back to. */
  const openedFrom = (): Layout | null => {
    const came = cameFrom();
    return came?.from === "overview" || came?.from === "tour" ? came.from : null;
  };
  /** Back to the overview or the tour the code was opened from, as the reader left it. */
  const backFromCode = () => {
    if (openedFrom() !== null) window.history.back();
  };
  // Back on the overview or the tour, however: the node or the step the code was opened from takes
  // the focus again, and the code's marks of where it was opened from go.
  const shownLayout = useRef(layout);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the layout changes.
  useEffect(() => {
    if (shownLayout.current === layout) return;
    shownLayout.current = layout;
    if (layout === "map") return;
    if (returnTo?.kind === "overview" && returnTo.node !== null) {
      const node = returnTo.node;
      setOverviewFocus((previous) => ({ key: node, n: (previous?.n ?? 0) + 1 }));
    }
    if (returnTo?.kind === "tour") {
      const { step } = returnTo;
      setLandOn((previous) => ({ step, n: (previous?.n ?? 0) + 1, inPlace: true }));
    }
    setReturnTo(null);
    setFromStep(null);
  }, [layout]);
  /** The tour on step `step`, or at its top for 0; `chosen` unless the page opens it by itself. */
  const enterTour = (step: number, chosen = true) => {
    setReturnTo(null);
    setLayout("tour", layout === "map" ? { from: "code", step } : null, chosen);
    setLandOn((previous) => ({ step, n: (previous?.n ?? 0) + 1 }));
  };
  // The tour opened by the page rather than the reviewer, which comes in with a transition of its
  // own: "opening" until the layout is the tour, "open" while it stays.
  const [byItself, setByItself] = useState<"opening" | "open" | null>(null);
  if (byItself === "opening" && understand) setByItself("open");
  if (byItself === "open" && !understand) setByItself(null);
  // When the run has ended, its tour too, on the page it was asked from and left untouched since,
  // the tour opens by itself: the reviewer asked for Claude's reading and is waiting for it.
  const runBusy = modelRunning || tourSwitch === "writing";
  const wasBusy = useRef(runBusy);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the run ends.
  useEffect(() => {
    const ended = wasBusy.current && !runBusy;
    wasBusy.current = runBusy;
    if (!ended) return;
    const failed =
      live.modelError !== null || MODEL_STAGES.some((stage) => live.stages[stage] === "failed");
    // A comment box open since before the request would be taken from under its writer: the line
    // comment's is the page's, a thread's reply keeps its own, so it's looked for.
    const writing =
      openComment !== null || document.querySelector("[data-slot=comment-field]") !== null;
    const open = tourSwitch === "ready" && !failed && !writing && asked.untouched();
    asked.forget();
    if (!open) return;
    setByItself("opening");
    enterTour(0, false);
  }, [runBusy, asked]);
  /** The map on an excerpt's lines, marked, under a label naming its step. */
  const openInCode = (step: TourStep, excerpt: TourExcerpt) => {
    toCode({ kind: "tour", step: step.number });
    setFromStep({ step, excerpt });
    writeSession(storedStepKey, step.number);
    // The label over the excerpt, which can start well below its part's top.
    scrollTo(TOUR_LANDING);
    setLandingHeld((previous) => previous + 1);
  };
  const openFileFromTour = (path: string) => {
    toCode({ kind: "overview", node: path });
    scrollTo(
      files.some((group) => group.file.path === path) ? fileAnchor(path) : MECHANICAL_ANCHOR,
    );
  };
  /**
   * Goes to a thread in the map, from the overview too, since the overview doesn't show threads:
   * scrolls it under the bar, opens it if it's folded, and gives it the focus.
   */
  const goToThread = (id: ThreadId) => {
    setNarrowed("thread");
    setCurrentThread(id);
    toCode();
    scrollTo(threadAnchor(id));
  };
  /**
   * Has the pager walk a type's findings, which goes nowhere, or the threads, going to the first
   * unless on one.
   */
  const narrow = (kind: Narrowing | null) => {
    setNarrowed(kind);
    if (kind !== "thread") return;
    const steps = threadSteps(orderedThreads);
    const [first] = steps;
    if (first !== undefined && !steps.some((thread) => thread.id === currentThread)) {
      goToThread(first.id);
    }
  };
  /**
   * A mismatch is one of Claude's points, the nth of the intent's, so Details goes to its card:
   * its own, or the finding that shows it.
   */
  const goToMismatch = (at: number) => {
    const id = PointId.parse(`m${at + 1}`);
    const shows = analysis.findings.find((finding) => finding.mismatch === `m${at + 1}`);
    goToPoint(
      points.some((point) => point.id === id) || shows === undefined ? id : PointId.parse(shows.id),
    );
  };
  /** The overview opens on the file in view. */
  const openOverview = () => {
    const path = fileInView;
    const at = path === null ? null : (overview.placeOf.get(path) ?? path);
    // Where it opens, whether or not the focus gets there: a hidden tab reports no focus.
    overviewAt.current = at;
    setReturnTo(null);
    setLayout("overview", { from: "code", at });
    if (path !== null) focusInOverview(path);
  };
  /** Opens a directory's or a file's first file in the map. */
  const openNode = (node: OverviewNode) => {
    const [path] = node.paths;
    const first = files.find((group) => group.file.path === path)?.partIds[0];
    if (path === undefined || first === undefined) return;
    toCode({ kind: "overview", node: node.key });
    scrollTo(fileAnchor(path));
  };
  /** Opens a part from a flow path in the map; Esc comes back to its file's stop. */
  const openFlowPart = (id: PartId, path: string | null) => {
    toCode({ kind: "overview", node: path ?? index.parts.get(id)?.file.path ?? null });
    showHunk(id, "map");
  };
  const switchLayout = () => {
    if (layout === "map") {
      // Opened from the overview or the tour: back to it, as the reader left it.
      if (openedFrom() !== null) return window.history.back();
      // With a tour, to the step last current; else the overview, on the file in view.
      if (tourReady) return enterTour(readStoredStep());
      if (overviewOn) openOverview();
      return;
    }
    // Opened from the code and not moved since: back to the very line the reader left.
    const came = cameFrom();
    if (came?.from === "code") {
      const unmoved =
        "step" in came
          ? understand && came.step === readStoredStep()
          : !understand && (flow !== null || came.at === overviewAt.current);
      if (unmoved) return window.history.back();
    }
    if (understand) {
      // To the current step's lines, as its Open in code.
      const step = tour?.steps.find((one) => one.number === readStoredStep());
      const [excerpt] = step?.excerpts ?? [];
      if (step !== undefined && excerpt !== undefined) return openInCode(step, excerpt);
      return toCode();
    }
    const node = [...overview.rows.flat(), ...overview.strip].find(
      (one) => one.key === overviewAt.current,
    );
    if (node !== undefined) return openNode(node);
    toCode();
  };
  /**
   * Shows the Code layout's other view, on the part being read when it has it, else the nearest
   * after it in reading order, else the nearest before.
   */
  const chooseView = (next: ReviewView) => {
    if (next === viewChoice || delta === null) return;
    const reading = allFiles.flatMap((group) => group.partIds);
    const nextShown =
      next === "all"
        ? new Set(reading)
        : new Set(viewGroups(allFiles, sinceHunks(delta), index).flatMap((group) => group.partIds));
    const target = keepPlace(partInView(), reading, nextShown);
    setViewChoice(next);
    if (target !== null) scrollTo(hunkAnchor(target));
  };
  /** The layout the bar's switch chose: from the code, back to the one it was opened from. */
  const chooseLayout = (next: Layout) => {
    if (next === layout) return;
    if (next === "map") return switchLayout();
    if (layout === "map" && openedFrom() === next) return window.history.back();
    if (next === "tour") return enterTour(readStoredStep());
    if (layout === "map") return openOverview();
    setReturnTo(null);
    setLayout("overview");
  };
  usePageFlags({
    toggles: [
      { label: "Overview", checked: overviewOn, onChange: (on) => setOverviewOn(() => on) },
      { label: "Tour (preview)", checked: tourOn, onChange: (on) => setTourOn(() => on) },
    ],
    choices: [
      ...(overviewOn
        ? [
            {
              label: "Overview (preview)",
              options: OVERVIEW_FORMS,
              value: overviewForm,
              onChange: (next: string) =>
                setOverviewForm((previous) => parseOverviewForm(next) ?? previous),
            },
          ]
        : []),
      {
        label: "Findings effort (preview)",
        options: FINDINGS_EFFORTS,
        value: findingsEffort,
        onChange: (next: string) =>
          setFindingsEffort((previous) => parseFindingsEffort(next) ?? previous),
      },
    ],
  });

  /**
   * Raises a point: a comment on its lines with its text and its suggestion, which
   * posts with the review under their name. With `add` it's saved as it is; otherwise the comment
   * box opens on it for the reviewer to edit. A draft already on those lines keeps what's in it:
   * the point's text goes after it, or, raised before, the draft opens as the reviewer left it.
   */
  const raisePoint = (point: Point, add = false) => {
    const partId = places.cardPart.get(point.id);
    const found = partId === undefined ? undefined : index.parts.get(partId);
    if (readOnly || partId === undefined || found === undefined) return;
    const fromLines =
      point.lines === null
        ? null
        : {
            side: point.lines.side,
            line: point.lines.line,
            ...(point.lines.startLine === point.lines.line
              ? {}
              : { startLine: point.lines.startLine }),
          };
    const firstChanged = found.hunk.lines.find((one) => one.kind !== "context");
    const place = fromLines ?? (firstChanged === undefined ? null : commentPlace(firstChanged));
    if (place === null) return;
    const text = point.explanation === "" ? point.title : `${point.title}\n\n${point.explanation}`;
    const hunkId = hunkIdOf(partId);
    const draft = hunkComments.find(
      (comment) =>
        comment.hunkId === hunkId && comment.side === place.side && comment.line === place.line,
    );
    const extras = {
      ...(point.suggestion === null ? {} : { suggestion: point.suggestion }),
    };
    if (draft === undefined) {
      writeComment(partId, { ...place, body: text, ...extras });
    } else if (pointStates.stateOf(point.id) !== "raised" && !draft.body.includes(text)) {
      writeComment(partId, {
        ...extras,
        ...draft,
        body: draft.body === "" ? text : `${draft.body}\n\n${text}`,
      });
    }
    goneTo(point.id);
    const state = pointStates.stateOf(point.id);
    void pointStates.setState(point.id, "raised");
    if (add) return;
    const { startLine } = draft ?? place;
    const opened = {
      side: place.side,
      line: place.line,
      ...(startLine === undefined ? {} : { startLine }),
    };
    setOpenComment({ partId, place: opened });
    raised.current = { partId, place: opened, before: draft, pointId: point.id, state };
    scrollTo(hunkAnchor(partId));
  };
  const onEscape = () => {
    if (layout === "map") backFromCode();
  };
  // The verdict is the reviewer's own, so a complete analysis can always be published.
  const canPublish = complete;
  useShortcuts({ close: onEscape }, layout === "map" && submitting === null && !showDetails);

  const prUrl = analysis.pullRequest?.url ?? pullRequestUrl(analysis.key.ref);
  const reanalyze = useMutation(client.startAnalysis);
  const retry = useMutation(client.retryAnalysis);
  const open = (id: AnalysisId) => {
    if (id === analysisId) restart();
    else navigate(reviewPath(id));
  };

  // The reviewer's verdict on the host, so an approval given on the host's own page counts too.
  // What they just did here stands until the status read after it answers, so the bar follows the
  // click rather than the read, which can fail.
  const [justDid, setJustDid] = useState<{
    readonly verdict: ReviewerVerdict | null;
    readonly over: PullRequestStatus | null;
  } | null>(null);
  const latestStatus = useRef(prStatus.status);
  latestStatus.current = prStatus.status;
  const hostVerdict =
    view.currentUserId === null
      ? null
      : (prStatus.status?.reviewers.find((reviewer) => reviewer.id === view.currentUserId)
          ?.verdict ?? null);
  const fresh = justDid !== null && justDid.over === prStatus.status;
  const yourVerdict = fresh ? justDid.verdict : hostVerdict;
  // What a review just sent, with a link to it on the host; the header's reviewers say it after.
  const announce = (verdict: PublicationVerdict, posted: number, url: string | null) =>
    toast.success(submittedLabel(verdict, posted), {
      ...(url !== null && {
        action: (
          <a href={url} target="_blank" rel="noreferrer" className="ml-auto text-primary">
            Open review
          </a>
        ),
      }),
    });
  const did = (verdict: ReviewerVerdict | null) => {
    setJustDid({ verdict, over: latestStatus.current });
    prStatus.reload();
  };
  // Approve posts the verdict alone. Its ID stays until the host answers, so a retry after a lost
  // answer doesn't approve twice.
  const approve = useMutation(client.publish);
  const approveId = useRef<PublicationId | null>(null);
  const approveNow = async () => {
    approveId.current ??= PublicationId.parse(crypto.randomUUID());
    const result = await approve.run(analysisId, {
      publicationId: approveId.current,
      summary: "",
      // Nothing is anchored on a line, so new commits don't keep the reviewer from approving.
      allowStale: true,
      hunkComments: [],
      verdict: "approve",
    });
    if (!result.ok) return;
    approveId.current = null;
    did("approved");
    announce("approve", 0, result.value.url);
    threads.reload();
    since.reload();
    void refetch();
  };
  const revoke = useMutation(client.revokeApproval);
  const revokeNow = async () => {
    const result = await revoke.run(analysisId);
    if (result.ok) did(null);
  };

  // What publishing will post on the code: the reviewer's comments, raised points among them.
  const toPost = hunkComments.length;
  const bar = barButtons({
    aiDone: MODEL_STAGES.every((stage) => live.stages[stage] === "done"),
    running: modelRunning,
    pending: toPost,
    isAuthor: view.isAuthor,
    stale: view.stale,
    verdict: yourVerdict,
    unseen: walked.some(
      (point) => !seenPoints.includes(point.id) && pointStates.stateOf(point.id) === "open",
    ),
  });
  const totals = useMemo(() => changeTotals(analysis.files), [analysis.files]);
  const failureTitle =
    pointStates.failure === null
      ? ""
      : (points.find((point) => point.id === pointStates.failure?.pointId)?.title ?? "");

  /**
   * "Don't flag things like this": the rule is saved as a preference the reviewer learned from the
   * point, which is then dismissed. A rule that isn't saved leaves the point as it was.
   */
  const saveRule = async (point: Point, rule: RuleFields): Promise<string | null> => {
    const saved = await client.addPreference({ ...rule, source: "learned" });
    if (!saved.ok) return failureReason(saved.error);
    void pointStates.setState(point.id, "dismissed");
    return null;
  };
  /** A point's questions to the model, which can be asked once the run's review has landed. */
  const conversationOf = (point: Point): PointConversation => ({
    exchanges: clarifications.of(point.id),
    onAsk: (question) => clarifications.ask(point.id, question),
    askable: complete && !modelRunning,
    open: clarifications.isOpen(point.id),
    onOpen: (open) => clarifications.setOpen(point.id, open),
  });
  const actionsOf = (point: Point): PointActions => ({
    state: pointStates.stateOf(point.id),
    saving: pointStates.isSaving(point.id),
    readOnly,
    current: activePoint === point.id,
    onRaise: stable.raisePoint,
    onState: stable.setPointState,
    leftOut: folded.has(point.id),
    onShow: showLeftOut,
    ruleScopes,
    onRule: stable.saveRule,
  });
  /** A point's card, with the lines its suggestion replaces and whether its draft is written. */
  const findingCard = (point: Point, partId: PartId | null) => {
    const found = partId === null ? undefined : index.parts.get(partId);
    const lines = point.lines;
    const inReview =
      partId !== null &&
      lines !== null &&
      commentsOf(partId).some(
        (comment) => comment.side === lines.side && comment.line === lines.line,
      );
    return (
      <FindingCard
        key={point.id}
        point={point}
        {...actionsOf(point)}
        family={family}
        conversation={conversationOf(point)}
        linesAbove={cardPlaces.rowsAbove.get(point.id) ?? 0}
        inReview={inReview}
        commented={commented.has(point.id)}
        removed={
          found === undefined || lines === null || lines.side === "old"
            ? null
            : coveredLines(found.hunk, lines.startLine, lines.line)
        }
        language={found === undefined ? null : languageOf(found.file)}
      />
    );
  };
  // The lines each part's points rest on, for the landing's wash; where points overlap, the first's.
  // A point landing in view gives its lines their place in the timeline.
  const pointLines = useMemo(() => {
    const byPart = new Map<PartId, Map<string, PointLine>>();
    for (const [partId, placed] of places.cards) {
      const lines = new Map<string, PointLine>();
      for (const point of placed) {
        // A point folded as left out marks no line.
        if (point.lines === null || folded.has(point.id)) continue;
        const { side, startLine, line: last } = point.lines;
        const at = landingAt(point.id);
        for (let line = startLine; line <= last; line += 1) {
          const key = `${side}:${line}`;
          if (lines.has(key)) continue;
          lines.set(key, {
            kind: pointTone(point),
            ...(at === undefined ? {} : { landing: { at } }),
          });
        }
      }
      if (lines.size > 0) byPart.set(partId, lines);
    }
    return byPart;
  }, [places, landingAt, folded]);
  const hunkFiles = useMemo(
    () =>
      new Map(
        analysis.files.flatMap((file) =>
          file.hunks.map((hunk) => [hunk.id, { hunk, file }] as const),
        ),
      ),
    [analysis.files],
  );
  // The lines of the step the map was opened from, which show its rail.
  const stepLines = useMemo(() => {
    if (fromStep === null) return null;
    const hunk = hunkFiles.get(fromStep.excerpt.hunkId)?.hunk;
    if (hunk === undefined) return null;
    const keys = hunk.lines.slice(fromStep.excerpt.start, fromStep.excerpt.end).flatMap((line) => {
      const place = commentPlace(line);
      return place === null ? [] : [`${place.side}:${place.line}`];
    });
    return { hunkId: fromStep.excerpt.hunkId, keys };
  }, [fromStep, hunkFiles]);
  const pointLinesOf = useCallback(
    (id: PartId) => {
      const own = pointLines.get(id);
      if (stepLines === null || hunkIdOf(id) !== stepLines.hunkId) return own;
      const merged = new Map<string, PointLine>(own ?? []);
      // The step's rail shows on all its lines, a point's too.
      for (const key of stepLines.keys) merged.set(key, { ...merged.get(key), kind: "step" });
      return merged;
    },
    [pointLines, stepLines],
  );
  /** A fold of point cards: fresh while it's landing if any of them is new to the page. */
  const fold = (
    together: readonly Point[],
    props: Pick<Parameters<typeof PointFold>[0], "row" | "className" | "bodyClassName">,
    children: ReactNode,
  ): ReactNode => {
    const [lead] = together;
    if (lead === undefined) return null;
    return (
      <PointFold
        key={lead.id}
        pointId={lead.id}
        fresh={together.some((point) => landing.fresh(point.id))}
        at={landingAt(lead.id)}
        {...props}
      >
        {children}
      </PointFold>
    );
  };
  // Points whose lines the part doesn't show, and links to cards on other parts.
  const pointsOn = (id: PartId): ReactNode => {
    const cards = cardPlaces.underHeader.get(id) ?? NO_POINTS;
    const mentions = places.mentions.get(id) ?? NO_POINTS;
    const label =
      fromStep !== null && fromStep.excerpt.partId === id ? (
        <TourLanding step={fromStep.step} excerpt={fromStep.excerpt} />
      ) : null;
    return label === null ? (
      pointFolds(cards, mentions, id)
    ) : (
      <>
        {label}
        {pointFolds(cards, mentions, id)}
      </>
    );
  };
  const pointFolds = (
    cards: readonly Point[],
    mentions: readonly Point[],
    id: PartId,
  ): ReactNode => {
    return fold(
      [...cards, ...mentions],
      { bodyClassName: "flex flex-col gap-2 border-b bg-surface-subtle p-3" },
      <>
        {cards.map((point) => findingCard(point, id))}
        {mentions.map((point) => (
          <PointMention key={point.id} point={point} onGo={stable.goToPoint} />
        ))}
      </>,
    );
  };
  // Points under the last of their lines, which they grow out from when they land.
  const pointsAt = (id: PartId, place: LinePlace): ReactNode => {
    const key = placeKey(place);
    const here = cardPlaces.underLine.get(id)?.get(key) ?? NO_POINTS;
    return fold(
      here,
      {
        row: true,
        className: PINNED,
        bodyClassName: cn("flex max-w-3xl flex-col gap-2 py-2 font-sans", CODE_INSET),
      },
      here.map((point) => findingCard(point, id)),
    );
  };
  // Map cards render again only when their signature changes, so their handlers call the latest.
  const latest = useRef({ goToPoint, raisePoint, saveRule });
  latest.current = { goToPoint, raisePoint, saveRule };
  const stable = useMemo(
    () => ({
      goToPoint: (id: PointId) => latest.current.goToPoint(id),
      raisePoint: (point: Point, add: boolean) => latest.current.raisePoint(point, add),
      saveRule: (point: Point, rule: RuleFields) => latest.current.saveRule(point, rule),
      setPointState: pointStates.setState,
    }),
    [pointStates.setState],
  );
  // A rule saved from a point is for its repository unless the reviewer chooses everywhere.
  const repo = analysis.key.ref.repo;
  const ruleScopes = useMemo(() => scopeOptions([repo]).reverse(), [repo]);
  /**
   * The raised point a draft was made from, with a guardrail: its card is on the draft's part, and
   * the draft is on the line its Add to review or Comment put it.
   */
  const guardedPointOf = (id: PartId, comment: LineComment): Point | undefined => {
    const found = index.parts.get(id);
    if (found === undefined) return undefined;
    const firstChanged = found.hunk.lines.find((one) => one.kind !== "context");
    const fallback = firstChanged === undefined ? null : commentPlace(firstChanged);
    return points.find((point) => {
      if (point.guardrail === undefined || places.cardPart.get(point.id) !== id) return false;
      if (pointStates.stateOf(point.id) !== "raised") return false;
      const place = point.lines === null ? fallback : point.lines;
      return place !== null && place.side === comment.side && place.line === comment.line;
    });
  };
  const signatureOf = (id: PartId): string => {
    const parts: unknown[] = [
      epochOf(analysis),
      readOnly,
      openComment?.partId === id ? JSON.stringify(openComment.place) : "",
      ...commentsOf(id).map((comment) => JSON.stringify(comment)),
    ];
    // A part with threads draws again when they change, or another becomes the current one.
    if (placement.onLine.has(id)) parts.push(epochOf(placement), activeThread ?? "");
    // And when a thread's fix check starts or lands.
    for (const thread of [...(placement.onLine.get(id)?.values() ?? [])].flat()) {
      const fix = fixChecks.byThread.get(thread.id);
      if (fix === undefined) continue;
      parts.push(thread.id, fix.check?.state, fix.check?.verdict, fix.facts.touched);
      parts.push(unfolded.has(thread.id));
      parts.push(fix.facts.tested?.path);
    }
    const cards = places.cards.get(id) ?? NO_POINTS;
    const mentions = places.mentions.get(id) ?? NO_POINTS;
    for (const point of cards) {
      parts.push(point.id, pointStates.stateOf(point.id), pointStates.isSaving(point.id));
      parts.push(activePoint === point.id, folded.has(point.id), commented.has(point.id));
      // Its conversation, the answer being written among it, whether it's open and can be added to.
      for (const one of clarifications.of(point.id)) parts.push(one.id, one.state, one.written);
      parts.push(clarifications.isOpen(point.id), complete && !modelRunning);
    }
    for (const point of mentions) parts.push(point.id);
    for (const point of [...cards, ...mentions]) {
      parts.push(landing.fresh(point.id), landingAt(point.id) ?? "");
    }
    if (stepLines !== null && hunkIdOf(id) === stepLines.hunkId) parts.push(fromStep?.excerpt.key);
    const sincePart = sinceOf(id);
    if (sincePart !== null) {
      parts.push(
        sincePart.kind,
        sincePart.first,
        sincePart.kind === "changed" && sincePart.against,
      );
    }
    return parts.join("\u0000");
  };
  /** A step's excerpt: its rows, drawn as a part's, with the comment box and the drafts on them. */
  const excerptCard = (excerpt: TourExcerpt): ReactNode => {
    const found = hunkFiles.get(excerpt.hunkId);
    if (found === undefined) return null;
    const shown = partHunk(found.hunk, excerpt);
    const onShownLine = (comment: HunkComment) =>
      comment.hunkId === excerpt.hunkId &&
      shown.lines.some((line) => {
        const place = commentPlace(line);
        return place !== null && place.side === comment.side && place.line === comment.line;
      });
    const open = openComment?.partId === excerpt.partId ? openComment.place : null;
    return (
      <HunkCard
        id={excerpt.partId}
        hunk={shown}
        file={found.file}
        risk={index.items([excerpt.partId])[0]?.risk ?? null}
        inFile
        comments={hunkComments.filter(onShownLine)}
        openComment={
          open !== null && shown.lines.some((line) => commentPlace(line)?.line === open.line)
            ? open
            : null
        }
        onOpenComment={openCommentOn}
        onCancelComment={cancelComment}
        {...(complete ? { onComment: writeComment, onCommentNow: postCommentNow } : {})}
        threadsAt={(place) => threadsAt(excerpt.partId, place)}
        hostComments={hostComments}
      />
    );
  };
  const deps: HunkDeps = {
    index,
    unchangedOf,
    commentsOf,
    openComment,
    onOpenComment: openCommentOn,
    onCancelComment: cancelComment,
    // Line comments stay open once a review is published: they go with the next, or post now.
    onComment: complete ? writeComment : undefined,
    ...(complete ? { onCommentNow: postCommentNow } : {}),
    // Under a saved draft a point with a guardrail made: the check, with Add to comment.
    draftNote: (id, comment, edit) => {
      const point = guardedPointOf(id, comment);
      return point?.guardrail === undefined ? null : (
        <DraftGuardrail
          guardrail={point.guardrail}
          family={family}
          body={comment.body}
          onEdit={edit}
        />
      );
    },
    marksOf,
    pointsOn,
    pointsAt,
    pointLinesOf,
    threadsAt,
    earlierThreads,
    openThreads,
    hostComments,
    sinceOf,
  };
  // The fix checks' calls for Run details: the view's, with those landed since it was read.
  const fixCheckCalls = (() => {
    const landed = new Map(
      [...fixChecks.byThread.values()].flatMap(({ check }) =>
        check === null ? [] : [[`${check.lastReviewHead} ${check.threadId}`, check] as const],
      ),
    );
    const all = new Map(
      view.fixChecks.map((check) => [`${check.lastReviewHead} ${check.threadId}`, check] as const),
    );
    for (const [key, check] of landed) all.set(key, check);
    const words = new Map((threads.list?.threads ?? []).map((one) => [one.id, firstWords(one, 8)]));
    return [...all.values()].map((check) => ({
      check,
      thread: words.get(check.threadId) ?? check.threadId,
    }));
  })();
  const before = (
    <>
      {places.unplaced.length > 0 && (
        <section aria-label="Points on no change shown here">
          {fold(
            places.unplaced,
            { bodyClassName: "flex flex-col gap-2" },
            places.unplaced.map((point) => findingCard(point, null)),
          )}
        </section>
      )}
    </>
  );

  return withCitations(
    view.lineHistory,
    <div
      data-slot="review-page"
      data-layout={layout}
      // The landing of Claude's results, which globals.css plays (useLanding).
      data-landing={landing.phase}
      className="mx-auto flex max-w-[1600px] flex-col gap-4"
    >
      <ReviewHeader
        view={view}
        repository={
          <RepositoryStatus
            analysis={analysis}
            searched={status?.cloneSearchFolder}
            copies={status?.downloadFolder}
          />
        }
        rerun={
          // From the landing's first painted frame, as the header's intent: in the render that's
          // measured it would move the line the landing holds.
          !landing.running &&
          !view.stale &&
          hasModelRun(live) &&
          !modelRunnable(live) && (
            <RerunButton
              analysis={live}
              choice={modelChoice}
              starting={runModel.pending}
              harness={harness}
              onRerun={() => setRerunning(true)}
            />
          )
        }
        intent={
          <IntentLine
            analysis={live}
            running={landing.running}
            onDetails={() => {
              detailsReturnFocus.current = true;
              setShowDetails(true);
            }}
          />
        }
        totals={totals}
        status={prStatus.status}
        statusError={prStatus.error}
        onRetryStatus={prStatus.reload}
        now={Date.now()}
      />
      <ReviewBar
        layout={
          analysis.stages.prep === "done" && (overviewOn || tourSwitch !== null || sinceSwitch) ? (
            <>
              {(overviewOn || tourSwitch !== null) && (
                <LayoutSwitch
                  layout={layout}
                  overview={overviewOn}
                  tour={tourSwitch}
                  steps={tourReady && tour !== null ? tour.steps.length : null}
                  family={family}
                  onChange={chooseLayout}
                />
              )}
              {sinceSwitch && (
                <SinceSwitch
                  view={shown === null ? "all" : "since"}
                  count={delta === null ? null : sinceCount(delta)}
                  onChange={chooseView}
                />
              )}
            </>
          ) : null
        }
        title={live.pullRequest?.title ?? null}
        claude={
          <ClaudeElement
            analysis={live}
            choice={modelChoice}
            running={landing.running}
            written={modelRunning ? written : NONE_WRITTEN}
            starting={runModel.pending}
            error={
              runModel.error !== null
                ? errorMessage(runModel.error)
                : reanalyze.error !== null
                  ? errorMessage(reanalyze.error)
                  : null
            }
            harness={harness}
            filesChanged={analysis.stages.prep === "done" ? totals.files : null}
            reanalyze={
              view.stale
                ? {
                    starting: reanalyze.pending,
                    onReanalyze: async () => {
                      const result = await reanalyze.run({ url: prUrl });
                      if (result.ok) open(result.value.analysisId);
                    },
                  }
                : null
            }
            points={walked}
            leftOut={folded.size}
            threads={threadChip(orderedThreads)}
            narrowed={narrowed === "thread" && threadStepCount > 0 ? narrowed : walkedType}
            onNarrow={narrow}
            onRun={async () => {
              asked.ask();
              const optionId = modelChoice.chosen?.id;
              const result = await runModel.run(analysisId, {
                ...(optionId === undefined ? {} : { optionId }),
                ...(explained ? { tour: true } : {}),
                findingsEffort,
              });
              if (!result.ok) return asked.forget();
              follow();
            }}
          >
            {!walkingThreads ? (
              <PointStepper
                points={walked}
                type={walkedType}
                onType={narrow}
                current={currentPoint}
                stateOf={pointStates.stateOf}
                onGo={goToPoint}
                family={family}
              />
            ) : (
              threadStepCount > 0 && (
                <ThreadStepper ordered={orderedThreads} current={currentThread} onGo={goToThread} />
              )
            )}
          </ClaudeElement>
        }
        tools={
          layout === "map" && (
            <Button
              variant="outline"
              size="sm"
              className="lg:hidden"
              aria-expanded={railOpen}
              aria-controls="review-tree-rail"
              onClick={() => setRailOpen(!railOpen)}
            >
              <FolderTreeIcon aria-hidden="true" />
              <span className="sr-only">{railOpen ? "Hide files" : "Show files"}</span>
            </Button>
          )
        }
        publish={
          canPublish && (
            <SubmitButtons
              buttons={bar}
              approving={approve.pending}
              revoking={revoke.pending}
              onApprove={() => void approveNow()}
              onRevoke={() => void revokeNow()}
              onSubmit={setSubmitting}
            />
          )
        }
        hairline={landing.running ? "running" : landing.phase === "landing" ? "finishing" : null}
      />

      {!complete && (
        <ProgressStrip stages={live.stages} shown={CODE_STAGES} filesFetched={live.filesFetched} />
      )}
      {live.error !== null && (
        <div className={cn(DANGER, "flex flex-col items-start gap-2")} role="alert">
          <p>
            The analysis failed at the {stageName(live.error.stage).toLowerCase()} stage:{" "}
            {live.error.message}
          </p>
          {retry.error !== null && <p>Couldn't retry. {errorMessage(retry.error)}</p>}
          <Button
            variant="outline"
            size="sm"
            disabled={retry.pending}
            onClick={async () => {
              const result = await retry.run(analysisId);
              if (result.ok) open(result.value.analysisId);
            }}
          >
            {retry.pending ? "Retrying…" : "Retry"}
          </Button>
        </div>
      )}
      {approve.error !== null && (
        <div
          className={cn(DANGER, "flex flex-wrap items-center justify-between gap-2")}
          role="alert"
        >
          <p>Couldn't approve. {errorMessage(approve.error)}</p>
          <Button variant="ghost" size="sm" onClick={approve.reset}>
            Dismiss
          </Button>
        </div>
      )}
      {revoke.error !== null && (
        <div
          className={cn(DANGER, "flex flex-wrap items-center justify-between gap-2")}
          role="alert"
        >
          <p>Couldn't revoke the approval. {errorMessage(revoke.error)}</p>
          <Button variant="ghost" size="sm" onClick={revoke.reset}>
            Dismiss
          </Button>
        </div>
      )}
      {pointStates.failure !== null && (
        <div
          className={cn(DANGER, "flex flex-wrap items-center justify-between gap-2")}
          role="alert"
        >
          <p>
            Couldn't save what you did with “{failureTitle}”. {pointStates.failure.message}
          </p>
          <Button variant="ghost" size="sm" onClick={pointStates.dismissFailure}>
            Dismiss
          </Button>
        </div>
      )}

      {threads.error !== null && (
        <div role="status" className={cn(WARNING, "flex flex-wrap items-center gap-3")}>
          <span>
            <span aria-hidden="true">ⓘ </span>
            Couldn't read the comments on the pull request. {errorMessage(threads.error)}
          </span>
          <Button variant="outline" size="sm" onClick={threads.reload}>
            Try again
          </Button>
        </div>
      )}
      {drafts.failure !== null && (
        <div role="alert" className={cn(WARNING, "flex flex-wrap items-center gap-3")}>
          <span>
            <span aria-hidden="true">ⓘ </span>
            Couldn't bring your drafts from the earlier analysis.{" "}
            {errorMessage(drafts.failure.error)}
          </span>
          <Button variant="outline" size="sm" onClick={drafts.failure.retry}>
            Try again
          </Button>
        </div>
      )}
      <DisplacedDrafts drafts={drafts.displaced} onDiscard={drafts.discardDisplaced} />
      {analysis.stages.prep !== "done" ? (
        <section aria-busy={analysis.status === "running"}>
          <p className="text-muted-foreground">
            {analysis.status === "running"
              ? "Reading the diff…"
              : "The diff couldn't be read, so there are no changes to show."}
          </p>
        </section>
      ) : layout === "map" ? (
        <div
          className={cn(
            MAP_GRID,
            "[&>aside]:hidden lg:[&>aside]:flex",
            railOpen && "[&>aside]:flex",
          )}
          style={rail.style}
        >
          <Rail width={rail.width} onResize={rail.resize}>
            <FileTree
              files={treeWithThreads}
              activePath={fileInView}
              onSelect={(path) => scrollTo(fileAnchor(path))}
              beside={<DiffViewSwitch value={diffChoice.choice} onChange={diffChoice.setChoice} />}
              className="min-h-0 flex-1"
            />
          </Rail>
          <DiffViewProvider value={diffView}>
            <MapLayout
              analysis={analysis}
              files={files}
              deps={deps}
              before={before}
              after={
                <>
                  {placement.elsewhere.length > 0 && (
                    <section
                      aria-label="Comments on other files"
                      className="flex flex-col gap-2 rounded-lg border bg-surface-subtle p-3"
                    >
                      <h2 className="text-caption font-medium text-muted-foreground">
                        Comments on files without a card here
                      </h2>
                      {placement.elsewhere.map((thread) => (
                        <div key={thread.id} className="flex flex-col gap-1">
                          <span className="font-mono text-code-compact">{thread.path}</span>
                          {threadView(thread, null)}
                        </div>
                      ))}
                    </section>
                  )}
                  {shown !== null && delta !== null && <GoneHunks hunks={delta.gone} />}
                </>
              }
              trailingProofs={trailing}
              scrollRequest={scrollRequest}
              signatureOf={signatureOf}
            />
          </DiffViewProvider>
        </div>
      ) : understand && tour !== null ? (
        <Understand
          tour={tour}
          stateOf={(point) => stateOf(point.id)}
          renderExcerpt={excerptCard}
          onOpenPoint={(point) => goToPoint(point.id)}
          onOpenInCode={openInCode}
          onCurrentStep={(step) => {
            if (step !== null) writeSession(storedStepKey, step);
          }}
          landOn={landOn}
          byItself={byItself !== null}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {noDataFlowLine !== null && (
            <p data-slot="no-data-flow" role="status" className="text-muted-foreground">
              {noDataFlowLine}
            </p>
          )}
          {dataFlow !== null ? (
            <DataFlow
              view={dataFlow}
              option={analysis.modelOption}
              focusKey={overviewFocus}
              onOpenFile={openFileFromTour}
            />
          ) : flow === null ? (
            <Overview
              overview={overview}
              focusKey={overviewFocus}
              currentPath={fileInView}
              onOpen={openNode}
              onExpand={(key) => setExpandedGroups((previous) => [...previous, key])}
              expandedGroups={expandedGroups}
              onCollapse={(key) =>
                setExpandedGroups((previous) => previous.filter((other) => other !== key))
              }
              onFocusNode={(key) => {
                overviewAt.current = key;
              }}
            />
          ) : overviewForm === "lanes" ? (
            <FlowLanes
              flow={flow}
              opened={flowOpened}
              onToggle={toggleFlow}
              focusKey={overviewFocus}
              onOpenPart={openFlowPart}
              onOpenFile={openFileFromTour}
            />
          ) : overviewForm === "bow-tie" ? (
            <FlowBowTie
              flow={flow}
              opened={flowOpened}
              onToggle={toggleFlow}
              focusKey={overviewFocus}
              onOpenPart={openFlowPart}
              onOpenFile={openFileFromTour}
            />
          ) : (
            <FlowRows
              flow={flow}
              focusKey={overviewFocus}
              onOpenPart={openFlowPart}
              onOpenFile={openFileFromTour}
            />
          )}
        </div>
      )}

      {complete && <SelectionComment onComment={openCommentOn} />}

      <footer className="flex items-center justify-end gap-3">
        <ModelCalls
          calls={live.modelCalls}
          usage={live.usage}
          clarifications={view.clarifications}
          fixChecks={fixCheckCalls}
          option={live.modelOption}
          findingsEffort={live.findingsEffort}
          guidance={live.guidance}
          leftOut={points.filter((point) => point.guidance?.effect === "left-out").length}
          preferences={scopePath({ kind: "repo", repo: analysis.key.ref.repo })}
          transcriptUrl={(transcript) => client.transcriptUrl(analysisId, transcript)}
          lineHistory={view.lineHistory}
          codeSearch={live.codeSearch}
        />
        {complete && !modelRunning && hasModelRun(live) && (
          // A new run of the code's stages under the same ID: the page starts afresh to follow it.
          <RemoveModelRun
            analysisId={analysisId}
            family={family}
            blocked={stillEnding(live, family)}
            // The page starts afresh, so nothing of the run is left in it, from what came back.
            onRemoved={(removed) => restart({ ...view, ...removed })}
          />
        )}
        <UsageFooter
          usage={live.usage}
          option={live.modelOption}
          guidance={live.guidance}
          calls={live.modelCalls}
          history={view.lineHistory?.given?.given === true}
        />
      </footer>

      {rerunning && modelChoice.chosen !== null && (
        <RerunModel
          analysisId={analysisId}
          view={view}
          family={family}
          chosen={modelChoice.chosen}
          tour={explained}
          findingsEffort={findingsEffort}
          onClose={() => setRerunning(false)}
          // The press is the request, as Request AI review's: input after it touches the page.
          onRerun={asked.ask}
          onRestart={(seed) => {
            if (!reviewInProgress(seed.analysis)) asked.forget();
            restart(seed);
          }}
        />
      )}
      {submitting !== null && (
        <PublishDialog
          analysisId={analysisId}
          hunkComments={hunkComments}
          formats={hostComments.formats}
          isAuthor={view.isAuthor}
          published={publication !== null}
          verdict={submitting}
          onClose={() => setSubmitting(null)}
          onPublished={(receipt, verdict, count) => {
            setSubmitting(null);
            // What was posted is a thread on the host now; read those instead of keeping both.
            setHunkComments((previous) => unposted(previous, receipt.postedCommentIds));
            threads.reload();
            since.reload();
            did(verdictAfter(verdict, yourVerdict));
            // The drafts leave the page at once; this says they went.
            announce(verdict, count, receipt.url);
            void refetch();
          }}
        />
      )}
      <CallPeek handle={callPeek} onGoTo={(id) => scrollTo(hunkAnchor(id))} />
      {showDetails && (
        <Dialog
          title={analysis.intent === null ? "What was asked" : "Intent"}
          onClose={() => setShowDetails(false)}
          className="sm:max-w-4xl"
          returnFocus={() => detailsReturnFocus.current}
        >
          {analysis.intent !== null ? (
            <IntentPanel
              intent={analysis.intent}
              tickets={analysis.tickets}
              missingTicketKeys={analysis.missingTicketKeys}
              onSelectMismatch={(at) => {
                // The code takes the focus, so closing doesn't hand it back to Details.
                detailsReturnFocus.current = false;
                setShowDetails(false);
                goToMismatch(at);
              }}
            />
          ) : (
            analysis.pullRequest !== null && (
              <StatedIntent
                pullRequest={analysis.pullRequest}
                tickets={analysis.tickets}
                missingTicketKeys={analysis.missingTicketKeys}
              />
            )
          )}
        </Dialog>
      )}
    </div>,
  );
};
