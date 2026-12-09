import type { Hunk, HunkId } from "../../domain/diff/index.ts";
import {
  citationsOn,
  historyRef,
  type LineHistory,
  type LineHistoryBlock,
} from "../../domain/history/index.ts";
import {
  type AnalysisId,
  checkGuidanceMark,
  type DataFlow,
  type DataFlowContext,
  type DataFlowProblem,
  type Effort,
  type Finding,
  FindingId,
  type FindingProblem,
  findingOf,
  findingsSoFar,
  type Guidance,
  type GuidanceMark,
  HARNESS_ROOT,
  type Intent,
  type IntentDraft,
  intentOf,
  keptDataFlow,
  keptSearch,
  keptSteps,
  MIN_STEPS,
  type ModelCall,
  type ModelError,
  type ModelPass,
  type ModelUsage,
  mendFindingHunks,
  mendMismatchHunks,
  mendStepHunks,
  type RefNames,
  refNames,
  type Searched,
  type Step,
  type StepContext,
  type StepProblem,
  strippable,
  validateDataFlow,
  validateFindings,
  validateHunkReferences,
  validateSteps,
  type WrittenFinding,
  withoutRefs,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  AnalysisInput,
  AnalysisModel,
  Clock,
  FindingDraft,
  Logger,
  PassError,
  PassOptions,
  PassOutput,
  PreviousAnswer,
  TourDraft,
} from "../ports/index.ts";
import {
  type CitationDrop,
  describeDroppedCitation,
  describeFindingProblem,
  describeFlowProblem,
  describeReadAs,
  describeRefTakenOut,
  describeStepProblem,
  describeUnknownInMismatch,
  hunkPlaces,
} from "./call-problems.ts";
import { type KeepTranscript, transcriptCatcher } from "./transcripts.ts";

export interface PassResult<T> {
  readonly outcome: Result<T, ModelError>;
  /** Every successful call, retries included. */
  readonly usage: readonly ModelUsage[];
  /** Every call, failed ones included. */
  readonly modelCalls: readonly ModelCall[];
  readonly warnings: readonly string[];
}

type PassCall<T> = (options?: PassOptions) => Promise<Result<PassOutput<T>, PassError>>;

export interface PassDeps {
  readonly logger: Logger;
  readonly clock: Clock;
  /** Keeps each call's transcript; without it none is kept. */
  readonly keepTranscript?: KeepTranscript;
}

/** An answer with each text of it the reviewer reads rewritten. */
type Rewrite<T> = (answer: T, text: (one: string) => string) => T;

interface Mended<T> {
  readonly value: T;
  /** What was mended, as the call's problems say it. */
  readonly notes: readonly string[];
}

/** `first`'s mending, then `second`'s on what it gave, with the notes of both. */
const mendBoth =
  <T>(first: (value: T) => Mended<T>, second: (value: T) => Mended<T>) =>
  (value: T): Mended<T> => {
    const once = first(value);
    const twice = second(once.value);
    return { value: twice.value, notes: [...once.notes, ...twice.notes] };
  };

/** The refs a run's prose can't have, by the guidance it was given and the pull request's own text. */
const proseRefs = (guidance: Guidance | null, { pullRequest, files }: AnalysisInput): RefNames =>
  refNames(guidance, [
    pullRequest.title,
    pullRequest.description,
    ...files.flatMap((file) => [
      file.headContent ?? "",
      ...file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.text)),
    ]),
  ]);

/** Takes the run's refs out of what the reviewer reads, so a ref it can't look up never shows. */
const refsOutOf = <T>(
  guidance: Guidance | null,
  input: AnalysisInput,
  rewrite: Rewrite<T>,
): ((answer: T) => Mended<T>) => {
  const names = proseRefs(guidance, input);
  return (answer) => {
    const found = new Set<string>();
    const value = rewrite(answer, (one) => {
      const { text, refs } = withoutRefs(one, names);
      for (const ref of refs) found.add(ref);
      return text;
    });
    const notes = [...found].map((ref) => describeRefTakenOut(ref, names.get(ref) ?? null));
    return { value, notes };
  };
};

/** Something the checks found wrong: what a retry is told, and what the call's record says. */
interface Problem {
  readonly told: string;
  readonly said: string;
}

/** What the checks found wrong with an answer, and whether a retry is worth it. */
interface Checked {
  readonly problems: readonly Problem[];
  /** False when repairing the answer loses nothing a retry would be likely to save. */
  readonly retry: boolean;
  /** Kept on the call and never told: what the checks can't tell is wrong. */
  readonly unsure?: readonly string[];
}

/** Worth a retry for any problem. */
const retryingAny = (problems: readonly Problem[]): Checked => ({
  problems,
  retry: problems.length > 0,
});

interface Answered<T> {
  readonly value: T;
  /** What a retry is told. */
  readonly problems: readonly string[];
  readonly retry: boolean;
}

/**
 * Calls a pass, and once more with feedback when its answer is invalid: unparseable, or with
 * problems `check` finds worth a retry, given that answer when it parsed, as mended. The answer comes back with whatever problems are left, for
 * the caller to repair; when the retry fails outright, or has more problems than the first answer,
 * the first is repaired instead. A call
 * whose read tool fails, or that uses up its rounds of reading, is made once more on the prompt
 * alone, and so is what follows it. Every call is traced, with when it ran, what it read and what
 * came of it: `mend` runs before the checks, and what it mended is among the call's problems without
 * a retry.
 */
const callChecked = async <T>(
  pass: ModelPass,
  call: PassCall<T>,
  /** The answer as the pass gives it, for the retry to change. */
  answerOf: (value: T) => PreviousAnswer,
  mend: (value: T) => Mended<T>,
  check: (value: T) => Checked,
  { logger, clock, keepTranscript }: PassDeps,
  /** How many harness files the pass's read tool can open; 0 when it has none. */
  readable: number,
): Promise<{
  outcome: Result<Answered<T>, ModelError>;
  usage: ModelUsage[];
  modelCalls: ModelCall[];
}> => {
  const usage: ModelUsage[] = [];
  const modelCalls: ModelCall[] = [];
  const attemptOnce = async (options?: PassOptions): Promise<Result<Answered<T>, ModelError>> => {
    const number = modelCalls.length + 1;
    const startedAt = clock.now();
    const transcript = transcriptCatcher();
    const called = await call({ ...options, onTranscript: transcript.onTranscript });
    const durationMs = Math.max(0, Date.parse(clock.now()) - Date.parse(startedAt));
    const result = called.ok ? ok({ ...called.value, ...mend(called.value.value) }) : called;
    const {
      problems,
      retry,
      unsure = [],
    } = result.ok ? check(result.value.value) : retryingAny([]);
    const found = result.ok
      ? [...problems.map(({ said }) => said), ...unsure, ...result.value.notes]
      : [];
    if (result.ok) usage.push({ ...result.value.usage, startedAt, durationMs });
    const reads = (result.ok ? result.value.reads : result.error.reads) ?? [];
    const searches = (result.ok ? result.value.searches : result.error.searches) ?? [];
    if (searches.length > 0) searched = searches;
    const session = result.ok ? result.value.session : result.error.session;
    const record: ModelCall = {
      pass,
      attempt: number,
      startedAt,
      durationMs,
      outcome: !result.ok ? "failed" : found.length > 0 ? "problems" : "ok",
      problems: found,
      error: result.ok ? null : { kind: result.error.kind, message: result.error.message },
      reads,
      ...(readable === 0
        ? {}
        : options?.withoutReader === true
          ? { reader: "off" as const }
          : { reader: "on" as const, readable }),
      ...(searches.length === 0 ? {} : { searches: searches.map(keptSearch) }),
      ...(session === undefined ? {} : { session }),
    };
    modelCalls.push(
      keepTranscript === undefined ? record : await keepTranscript(record, transcript.caught()),
    );
    if (!result.ok) {
      logger.warn("Model call failed", {
        pass,
        attempt: number,
        durationMs,
        kind: result.error.kind,
        message: result.error.message,
        reads: reads.length,
        searches: searches.length,
      });
      return result;
    }
    logger.info("Model call answered", {
      pass,
      attempt: number,
      durationMs,
      problems: found,
      reads: reads.length,
      searches: searches.length,
    });
    return ok({ value: result.value.value, problems: problems.map(({ told }) => told), retry });
  };
  /** The searches the latest call that asked was given, which a retry is given again. */
  let searched: readonly Searched[] = [];
  let withoutReader = false;
  let withoutSearch = false;
  const unasked = (options?: PassOptions): PassOptions => ({
    ...options,
    ...(withoutReader ? { withoutReader } : {}),
    ...(withoutSearch ? { withoutSearch, search: null } : {}),
  });
  const attempt = async (options?: PassOptions): Promise<Result<Answered<T>, ModelError>> => {
    for (;;) {
      const result = await attemptOnce(unasked(options));
      if (result.ok) return result;
      if (result.error.kind === "reader" && !withoutReader) {
        logger.info("Running a model pass again without the read tool", { pass });
        withoutReader = true;
      } else if (result.error.kind === "search" && !withoutSearch) {
        logger.info("Running a model pass again without code search", { pass });
        withoutSearch = true;
      } else {
        return result;
      }
    }
  };
  /** A retry mends the answer it's given, with the searches that answer rested on, and can't ask. */
  const retrying = (): PassOptions => (searched.length === 0 ? {} : { searched, search: null });

  const first = await attempt();
  if (!first.ok && first.error.kind !== "invalid-output")
    return { outcome: first, usage, modelCalls };
  if (first.ok && !first.value.retry) return { outcome: first, usage, modelCalls };
  const feedback = first.ok ? first.value.problems : [first.error.message];

  logger.info("Retrying a model pass with feedback", { pass, problems: feedback.length });
  const second = await attempt(
    first.ok
      ? { feedback, previous: answerOf(first.value.value), ...retrying() }
      : { feedback, ...retrying() },
  );
  if (!first.ok) return { outcome: second, usage, modelCalls };
  if (!second.ok) {
    logger.warn("A model pass retry failed; repairing the first answer", {
      pass,
      error: second.error.message,
    });
    return { outcome: first, usage, modelCalls };
  }
  // A retry writes the whole answer again, so it can be wrong in more places than the first.
  if (second.value.problems.length > first.value.problems.length) {
    logger.warn("A model pass retry had more problems; repairing the first answer", {
      pass,
      first: first.value.problems.length,
      retry: second.value.problems.length,
    });
    return { outcome: first, usage, modelCalls };
  }
  return { outcome: second, usage, modelCalls };
};

/** Whether a mark's file was in the prompt, or left for the pass to read and read by it. */
const readIfLeft = (
  mark: GuidanceMark | null,
  guidance: Guidance | null,
  calls: readonly ModelCall[],
): boolean => {
  const file = guidance?.guidelines.find((one) => one.ref === mark?.ref);
  if (file === undefined || file.given === "prompt") return true;
  const path = `${HARNESS_ROOT}/${file.path}`;
  return calls.some((call) =>
    call.reads.some((read) => read.outcome === "read" && read.path === path),
  );
};

/**
 * A finding's guidance mark when it checks out against what the run was given and the pass's
 * calls read, else null: the point stays, unmarked, so the reviewer sees it as any other. Logged,
 * never retried.
 */
const checkedMark = (
  mark: GuidanceMark | null,
  guidance: Guidance | null,
  calls: readonly ModelCall[],
  logger: Logger,
  on: Readonly<Record<string, unknown>>,
): GuidanceMark | null => {
  const checked = readIfLeft(mark, guidance, calls) ? checkGuidanceMark(mark, guidance) : null;
  if (mark !== null && checked === null) {
    logger.warn("Dropped a guidance mark that doesn't check out", { ...on, ...mark });
  }
  return checked;
};

const readableIn = ({ harness }: AnalysisInput): number => harness?.files.length ?? 0;

const unknownFeedback = (hunkId: string): string => `${hunkId} isn't a hunk of this pull request.`;

const intentTexts: Rewrite<IntentDraft> = ({ stated, inferred, mismatches }, text) => ({
  stated: stated === null ? null : { ...stated, summary: text(stated.summary) },
  inferred: {
    summary: text(inferred.summary),
    behaviorChanges: inferred.behaviorChanges.map(text),
  },
  mismatches: mismatches.map((one) => ({ ...one, description: text(one.description) })),
});

export const runIntent = async (
  model: AnalysisModel,
  input: AnalysisInput,
  knownHunks: ReadonlySet<HunkId>,
  deps: PassDeps,
  onAnswering?: () => void,
  guidance: Guidance | null = null,
): Promise<PassResult<Intent>> => {
  const unknownIn = (intent: IntentDraft) =>
    validateHunkReferences(
      knownHunks,
      intent.mismatches.flatMap((mismatch) => mismatch.hunkIds),
    );
  // A hunk is told once, however many mismatches name it, and said for each that does.
  const unknownProblems = (intent: IntentDraft): Problem[] =>
    unknownIn(intent).map((hunkId) => ({
      told: unknownFeedback(hunkId),
      said: intent.mismatches
        .flatMap((mismatch, at) =>
          mismatch.hunkIds.includes(hunkId) ? [describeUnknownInMismatch(intent, at, hunkId)] : [],
        )
        .join("; "),
    }));
  const places = hunkPlaces(input);
  const mendHunks = (intent: IntentDraft): Mended<IntentDraft> => {
    const { intent: value, mended } = mendMismatchHunks(intent, knownHunks);
    const notes = mended.map((one) => describeReadAs(`Mismatch ${one.mismatch + 1}`, one, places));
    return { value, notes };
  };
  const { outcome, usage, modelCalls } = await callChecked(
    "intent",
    (options) =>
      model.intent(input, onAnswering === undefined ? options : { ...options, onAnswering }),
    (intent) => ({ pass: "intent", intent }),
    mendBoth(mendHunks, refsOutOf(guidance, input, intentTexts)),
    (intent) => retryingAny(unknownProblems(intent)),
    deps,
    readableIn(input),
  );
  if (!outcome.ok) return { outcome, usage, modelCalls, warnings: [] };
  const { value: draft, problems } = outcome.value;
  // Not a warning on the page: the reviewer can't act on the model's mistake.
  if (problems.length > 0) {
    deps.logger.warn("Dropped unknown hunk references from intent mismatches", {
      count: unknownIn(draft).length,
    });
  }
  return { outcome: ok(intentOf(draft, knownHunks)), usage, modelCalls, warnings: [] };
};

const findingFeedback = (problem: FindingProblem): string => {
  const finding = `Finding ${problem.index + 1}`;
  switch (problem.kind) {
    case "unknown-hunk":
      return `${finding} rests on ${problem.hunkId}, which isn't a hunk of this pull request.`;
    case "lines-outside":
      return `${finding}'s lines aren't lines ${problem.hunkId} shows on that side.`;
    case "blank":
      return `${finding} has a blank title.`;
    case "suggestion-old-side":
      return `${finding} suggests a change for "-" lines; a suggestion replaces only new-side lines, so give none or rest the finding on new-side lines.`;
  }
};

const findingTexts: Rewrite<FindingDraft[]> = (drafts, text) =>
  drafts.map((draft) => ({
    ...draft,
    title: text(draft.title),
    explanation: text(draft.explanation),
  }));

/**
 * Findings on lines the PR's hunks show, with no mismatch until the link call says which each
 * shows. One still invalid after the retry is dropped and logged, not shown: the reviewer can't act
 * on the model's mistake. One wrong only in its suggestion or guidance mark keeps its place without
 * them.
 */
/**
 * Says the findings written so far each time the list changes: as the answer streams, each one
 * that closes, and an empty list when another call of the pass starts it again.
 */
const reportingProgress = (
  onProgress: (findings: readonly WrittenFinding[]) => void,
  names: RefNames,
): ((options?: PassOptions) => PassOptions) => {
  let shown = "[]";
  const report = (findings: readonly WrittenFinding[]) => {
    const now = JSON.stringify(findings);
    if (now === shown) return;
    shown = now;
    onProgress(findings);
  };
  return (options) => {
    report([]);
    return { ...options, onPartial: (text) => report(findingsSoFar(text, names)) };
  };
};

/** The line history a run was given, which its findings' citations are checked against. */
export interface CitedHistory {
  readonly history: LineHistory;
  readonly block: LineHistoryBlock;
  readonly analysisId: AnalysisId;
  /** The run's model option, for the log. */
  readonly run: string;
}

/** A citation the checks drop: the finding's, its ref as the block wrote it, and why. */
interface DroppedCitation {
  readonly index: number;
  readonly ref: string;
  readonly why: CitationDrop;
}

/** Each finding's citations its hunk's history doesn't have, by the ref the model wrote. */
const droppedCitations = (
  drafts: readonly FindingDraft[],
  cited: CitedHistory | null,
): DroppedCitation[] => {
  if (cited === null) return [];
  const refs = new Map(
    cited.block.pastChanges.map((change, at) => [change.commit, historyRef(at)]),
  );
  return drafts.flatMap((draft, index) => {
    const kept = new Set(
      citationsOn({ lines: draft.lines, history: draft.history ?? [] }, cited.history),
    );
    return [...new Set(draft.history ?? [])].flatMap((commit): DroppedCitation[] => {
      if (kept.has(commit)) return [];
      const ref = refs.get(commit);
      return [
        ref === undefined
          ? { index, ref: commit, why: "unknown-ref" }
          : { index, ref, why: "not-on-hunk" },
      ];
    });
  });
};

const citationFeedback = ({ index, ref }: DroppedCitation, draft: FindingDraft | undefined) =>
  `Finding ${index + 1} cites ${ref}, which isn't in the line history of ${draft?.lines.hunkId ?? "its hunk"}. Cite only the refs <line_history> gives that hunk, or none.`;

export const runFindings = async (
  model: AnalysisModel,
  input: AnalysisInput,
  hunks: ReadonlyMap<HunkId, Hunk>,
  deps: PassDeps,
  guidance: Guidance | null = null,
  onProgress: ((findings: readonly WrittenFinding[]) => void) | null = null,
  /** The run's line history; null when it was given none. */
  cited: CitedHistory | null = null,
): Promise<PassResult<Finding[]>> => {
  const streamed =
    onProgress === null ? null : reportingProgress(onProgress, proseRefs(guidance, input));
  const places = hunkPlaces(input);
  const mendHunks = (drafts: FindingDraft[]): Mended<FindingDraft[]> => {
    const { findings, mended } = mendFindingHunks(drafts, hunks);
    const notes = mended.map((one) => describeReadAs(`Finding ${one.index + 1}`, one, places));
    return { value: findings, notes };
  };
  const { outcome, usage, modelCalls } = await callChecked(
    "findings",
    (options) => model.findings(input, streamed === null ? options : streamed(options)),
    (findings) => ({ pass: "findings", findings }),
    mendBoth(mendHunks, refsOutOf(guidance, input, findingTexts)),
    (drafts) => {
      const invalid = validateFindings(drafts, hunks).map((problem) => ({
        told: findingFeedback(problem),
        said: describeFindingProblem(problem, drafts, hunks),
      }));
      // A citation the checks drop is told to a retry another problem asks for, and never asks for one.
      const citations = droppedCitations(drafts, cited).flatMap((drop) => {
        const draft = drafts[drop.index];
        return draft === undefined
          ? []
          : [
              {
                told: citationFeedback(drop, draft),
                said: describeDroppedCitation(drop.index, draft, drop.ref, drop.why, hunks),
              },
            ];
      });
      return { problems: [...invalid, ...citations], retry: invalid.length > 0 };
    },
    deps,
    readableIn(input),
  );
  if (!outcome.ok) return { outcome, usage, modelCalls, warnings: [] };
  const drafts = outcome.value.value;
  const problems = validateFindings(drafts, hunks);
  const invalid = new Set(problems.filter((one) => !strippable(one)).map((one) => one.index));
  if (invalid.size > 0) deps.logger.warn("Dropped invalid findings", { count: invalid.size });
  const stripped = (index: number, kind: FindingProblem["kind"]) =>
    problems.some((one) => one.index === index && one.kind === kind);
  if (cited !== null) {
    for (const { index, ref, why } of droppedCitations(drafts, cited)) {
      deps.logger.info("Dropped a finding's citation", {
        analysisId: cited.analysisId,
        run: cited.run,
        finding: index + 1,
        ref,
        why,
      });
    }
  }
  const kept = drafts.flatMap((draft, index) => {
    const finding = invalid.has(index) ? null : findingOf(draft, hunks);
    if (finding === null) return [];
    const history =
      cited === null
        ? []
        : citationsOn({ ...finding, history: draft.history ?? [] }, cited.history);
    return [
      {
        ...finding,
        ...(history.length === 0 ? {} : { history }),
        ...(stripped(index, "suggestion-old-side") ? { suggestion: null } : {}),
        guidance: checkedMark(finding.guidance, guidance, modelCalls, deps.logger, {
          finding: index + 1,
        }),
      },
    ];
  });
  return {
    outcome: ok(kept.map((draft, index) => ({ ...draft, id: FindingId.parse(`f${index + 1}`) }))),
    usage,
    modelCalls,
    warnings: [],
  };
};

/**
 * The model with every pass told that the run asked for the tour, so they all send the answer
 * schema with the steps pass's variant and share one cache.
 */
export const askingForTour = (model: AnalysisModel): AnalysisModel => ({
  version: model.version,
  readsHarness: model.readsHarness,
  checkSize: (input, options) => model.checkSize(input, options),
  intent: (input, options) => model.intent(input, { ...options, tour: true }),
  findings: (input, options) => model.findings(input, { ...options, tour: true }),
  steps: (input, options) => model.steps(input, { ...options, tour: true }),
});

/** The model with its findings pass asked for `effort`; the other passes keep their own. */
export const askingFindingsFor = (model: AnalysisModel, effort: Effort): AnalysisModel => ({
  version: model.version,
  readsHarness: model.readsHarness,
  checkSize: (input, options) => model.checkSize(input, options),
  intent: (input, options) => model.intent(input, options),
  findings: (input, options) => model.findings(input, { ...options, effort }),
  steps: (input, options) => model.steps(input, options),
});

const stepFeedback = (problem: StepProblem): string => {
  const step = `Step ${problem.step + 1}`;
  switch (problem.kind) {
    case "unknown-hunk":
      return `${step}'s excerpt ${problem.excerpt + 1} rests on ${problem.hunkId}, which isn't a hunk of this pull request.`;
    case "mechanical":
      return `${step}'s excerpt ${problem.excerpt + 1} rests on ${problem.hunkId}, a mechanical hunk sent as stats only. Use hunks sent in full.`;
    case "lines-outside":
      return `${step}'s excerpt ${problem.excerpt + 1} has lines ${problem.hunkId} doesn't show on that side.`;
    case "overlap":
      return `${step}'s two excerpts show some of the same lines. Give one excerpt, or two that share no line.`;
    case "too-many":
      return `${step} is past the seventh. Merge neighboring steps into at most 7.`;
    case "blank":
      return `${step} has a blank sentence.`;
    case "excerpts":
      return `${step} has ${problem.count} excerpts. Give one, or two.`;
  }
};

const flowFeedback = (problem: DataFlowProblem): string => {
  const station = `Station ${problem.station + 1} of the flow`;
  switch (problem.kind) {
    case "unknown-file":
      return `${station} lists ${problem.path}, which isn't a changed file of this pull request. Use paths as the data gives them.`;
    case "repeated-file":
      return `${station} lists ${problem.path}, which an earlier station or its own files already have. A file goes in one place.`;
    case "unnamed":
      return `${station} has no name.`;
    case "no-files":
      return `${station} has no changed file of this pull request in files.`;
    case "too-many":
      return `${station} is past the seventh. Merge neighboring stations into at most 7.`;
    case "unlinked":
      return `Nothing the code found joins station ${problem.station + 1} of the flow to station ${problem.next + 1}: none of their files calls, names or requests one of the other's. Kept, its arrow marked not checked.`;
  }
};

const tourTexts: Rewrite<TourDraft> = ({ steps, flow }, text) => {
  const optional = (one: string | null) => (one === null ? null : text(one));
  return {
    steps: steps.map((draft) => ({
      ...draft,
      title: text(draft.title),
      sentence: text(draft.sentence),
    })),
    flow:
      flow === null
        ? null
        : {
            source: optional(flow.source),
            stations: flow.stations.map((station) => ({
              ...station,
              name: text(station.name),
              when: optional(station.when),
              gives: optional(station.gives),
            })),
            end: optional(flow.end),
          },
  };
};

/** The steps pass's two results: the tour, or why there's none, and the data flow or none. */
export interface TourResult extends PassResult<Step[]> {
  readonly flow: DataFlow | null;
}

/**
 * The page's tour and the change's data flow: what the model wrote, checked. What's wrong is
 * repaired as `keptSteps` and `keptDataFlow` say and logged, and is worth the one retry only when
 * repairing would leave a tour of fewer than three steps, or no flow, from an answer that had them:
 * a retry writes the whole answer again, and a second telling of what was right can come back with
 * new problems. An answer of fewer than three steps is no tour: the change is too small for one. An
 * answer the checks leave with fewer than three is no tour either, and the reason is the pass's
 * error, which the page shows. The flow stands or falls by its own checks.
 */
export const runSteps = async (
  model: AnalysisModel,
  input: AnalysisInput,
  context: StepContext,
  flowContext: DataFlowContext,
  deps: PassDeps,
  guidance: Guidance | null = null,
): Promise<TourResult> => {
  const flowProblems = (flow: DataFlow | null) =>
    flow === null ? [] : validateDataFlow(flow, flowContext);
  const places = hunkPlaces(input);
  const mendHunks = (tour: TourDraft): Mended<TourDraft> => {
    const { steps, mended } = mendStepHunks(tour.steps, context);
    const notes = mended.map((one) =>
      describeReadAs(`Step ${one.step + 1}'s excerpt ${one.excerpt + 1}`, one, places),
    );
    return { value: { ...tour, steps }, notes };
  };
  const { outcome, usage, modelCalls } = await callChecked(
    "steps",
    (options) => model.steps(input, options),
    ({ steps, flow }) => ({ pass: "steps", steps, flow }),
    mendBoth(mendHunks, refsOutOf(guidance, input, tourTexts)),
    ({ steps, flow }) => {
      const stepProblems = validateSteps(steps, context);
      // The code finds no join across languages or through a store, so neighbors it finds none
      // between aren't wrong, and a retry told so moved the stations of a flow that was right.
      const unjoined = flowProblems(flow).filter((problem) => problem.kind === "unlinked");
      const wrongInFlow = flowProblems(flow).filter((problem) => problem.kind !== "unlinked");
      const tourLost =
        steps.length >= MIN_STEPS && keptSteps(steps, stepProblems, context).length < MIN_STEPS;
      const flowLost =
        flow !== null && wrongInFlow.length > 0 && keptDataFlow(flow, flowContext) === null;
      return {
        problems: [
          ...stepProblems.map((problem) => ({
            told: stepFeedback(problem),
            said: describeStepProblem(problem, { steps, flow }, context.hunks),
          })),
          ...wrongInFlow.map((problem) => ({
            told: flowFeedback(problem),
            said: describeFlowProblem(problem, flow),
          })),
        ],
        retry: tourLost || flowLost,
        unsure: unjoined.map((problem) => describeFlowProblem(problem, flow)),
      };
    },
    deps,
    readableIn(input),
  );
  if (!outcome.ok) return { outcome, usage, modelCalls, warnings: [], flow: null };
  const { steps: drafts, flow: drafted } = outcome.value.value;
  const leftInFlow = flowProblems(drafted);
  if (leftInFlow.length > 0) {
    deps.logger.warn("Repaired the data flow the checks found wrong", {
      problems: leftInFlow.map(flowFeedback),
    });
  }
  const flow = drafted === null ? null : keptDataFlow(drafted, flowContext);
  if (drafts.length < MIN_STEPS) return { outcome: ok([]), usage, modelCalls, warnings: [], flow };
  const problems = validateSteps(drafts, context);
  if (problems.length > 0) {
    deps.logger.warn("Repaired the steps the checks found wrong", {
      problems: problems.map(stepFeedback),
    });
  }
  const steps = keptSteps(drafts, problems, context);
  if (steps.length < MIN_STEPS) {
    return {
      outcome: err({
        kind: "invalid-output",
        message: `Only ${steps.length} of the tour's ${drafts.length} steps showed lines of this pull request, and a tour needs ${MIN_STEPS}`,
      }),
      usage,
      modelCalls,
      warnings: [],
      flow,
    };
  }
  return { outcome: ok(steps), usage, modelCalls, warnings: [], flow };
};
