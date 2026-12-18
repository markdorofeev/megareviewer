import {
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
} from "../src/application/events/index.ts";
import type {
  AnalysisInput,
  AnalysisModel,
  CodeParser,
  CodeSearch,
  Logger,
  MismatchLinker,
} from "../src/application/ports/index.ts";
import {
  FakeCheckoutDiffs,
  FakeCodeSearch,
  FakeGitHost,
  FakeHarnessSource,
  FakeLineHistory,
  FakeLocalCheckout,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakeRepositoryCopies,
  FakeTicketSource,
  fakeModelOption,
  InMemoryAnalysisStore,
  InMemoryFeatureFlagStore,
  InMemoryFileCache,
  InMemoryHarnessStore,
  InMemoryKnownCheckouts,
  InMemoryLineHistoryStore,
  InMemoryPreferenceStore,
  InMemoryTranscriptStore,
  type PullRequestFixture,
} from "../src/application/testing/index.ts";
import { createUseCases } from "../src/application/use-cases/index.ts";
import { type Analysis, inProgress, modelRunnable } from "../src/domain/review/index.ts";
import { err, ok, type Result } from "../src/domain/shared/index.ts";
import { type CaseGuidance, giveGuidance } from "./guidance.ts";
import { type CaseHistory, cloneOf } from "./history.ts";

export const systemClock = {
  now: () => new Date().toISOString(),
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref()),
};

export const quietLogger = (onProblem: (line: string) => void = () => {}): Logger => ({
  debug: () => {},
  info: () => {},
  warn: (message, fields) => onProblem(`warn: ${message} ${JSON.stringify(fields ?? {})}`),
  error: (message, fields) => onProblem(`error: ${message} ${JSON.stringify(fields ?? {})}`),
});

export interface AnalyzeOptions {
  readonly model: AnalysisModel;
  /** The run's link call; none without it, which links nothing. */
  readonly linker?: MismatchLinker;
  readonly parser: CodeParser;
  /** The reviewer's other repositories; given, the run has the code-search flag on. */
  readonly codeSearch?: CodeSearch;
  readonly logger: Logger;
  /** The whole analysis, from start to complete or failed. */
  readonly timeoutMs: number;
  /** The reviewer's preferences and the repository's guideline files, for a case that has them. */
  readonly guidance?: CaseGuidance | undefined;
  /** The repository's files the PR doesn't change, for a case whose run has a checkout. */
  readonly checkoutFiles?: Readonly<Record<string, string>> | undefined;
  /**
   * The repository's history, for a case whose run reads line history: the flag on, and a clone
   * with the base commit. The model runs once it's read, which a reviewer's run doesn't wait for.
   */
  readonly lineHistory?: CaseHistory | undefined;
}

export interface CaseRun {
  readonly analysis: Analysis;
  /** What the model was given first, which the judge reads; null when the model never ran. */
  readonly input: AnalysisInput | null;
}

/** The model, keeping the input of its first call. Every call of a run gets the same PR. */
const recordingInput = (model: AnalysisModel) => {
  let input: AnalysisInput | null = null;
  const keep = (given: AnalysisInput) => {
    input ??= given;
  };
  const recording: AnalysisModel = {
    version: model.version,
    readsHarness: model.readsHarness,
    checkSize: (given) => {
      keep(given);
      return model.checkSize(given);
    },
    intent: (given, options) => {
      keep(given);
      return model.intent(given, options);
    },
    findings: (given, options) => {
      keep(given);
      return model.findings(given, options);
    },
    steps: (given, options) => {
      keep(given);
      return model.steps(given, options);
    },
  };
  return { model: recording, input: () => input };
};

/**
 * Runs the analysis pipeline on one case, as the CLI would: the case's PR on a fake host, its
 * tickets in a fake Jira, the given model and parser, an in-memory store, the case's guidance
 * where a run reads it, and a checkout when the case has files outside its PR. Once the code's analysis completes, runs the model on it, as "Request AI
 * review" does. Resolves with the analysis and the model's input once both end; an error only
 * when it didn't start or ran out of time.
 */
export const analyzeCase = async (
  fixture: PullRequestFixture,
  options: AnalyzeOptions,
): Promise<Result<CaseRun, string>> => {
  const { host } = fixture.pullRequest.ref.repo;
  const recorded = recordingInput(options.model);
  const store = new InMemoryAnalysisStore();
  const preferences = new InMemoryPreferenceStore();
  const harnessSource = new FakeHarnessSource({ host });
  const gitHost = new FakeGitHost({ host, fixtures: [fixture], clock: systemClock });
  if (options.guidance !== undefined) {
    await giveGuidance(options.guidance, fixture, { host: gitHost, harnessSource, preferences });
  }
  const history = options.lineHistory;
  // A clone to read history from is the reviewer's own, so it has the head commit's files too.
  const checkouts = new FakeLocalCheckouts(
    options.checkoutFiles === undefined && history === undefined
      ? null
      : {
          checkout: new FakeLocalCheckout({
            [fixture.pullRequest.headSha]: { ...options.checkoutFiles, ...fixture.headFiles },
          }),
          dir: "/eval",
          namesRepo: true,
        },
  );
  const events = createAnalysisEvents();
  const useCases = createUseCases(
    {
      hosts: { [host]: gitHost },
      tickets: new FakeTicketSource({
        tickets: [...fixture.tickets, ...(history?.tickets ?? [])],
      }),
      models: new FakeModelCatalog({
        model: recorded.model,
        ...(options.linker === undefined ? {} : { linker: options.linker }),
        options: [fakeModelOption({ via: "the eval's model" })],
      }),
      store,
      fileCache: new InMemoryFileCache(),
      lineHistory: new FakeLineHistory(
        history === undefined ? {} : { "/eval": cloneOf(history, fixture.pullRequest.baseSha) },
      ),
      lineHistoryStore: new InMemoryLineHistoryStore(),
      featureFlags: new InMemoryFeatureFlagStore([
        ...(history === undefined ? [] : [["line-history", true] as const]),
        ...(options.codeSearch === undefined ? [] : [["code-search", true] as const]),
      ]),
      transcripts: new InMemoryTranscriptStore(),
      preferences,
      history: {},
      checkouts,
      harnessSource: () => harnessSource,
      harnessStore: new InMemoryHarnessStore(),
      knownCheckouts: new InMemoryKnownCheckouts(),
      copies: new FakeRepositoryCopies(),
      threads: {},
      statuses: {},
      pullRequestHistory: {},
      checkoutDiffs: new FakeCheckoutDiffs(),
      parser: options.parser,
      codeSearch: options.codeSearch ?? new FakeCodeSearch(),
      events,
      clarificationEvents: createClarificationEvents(),
      fixCheckEvents: createFixCheckEvents(),
      clock: systemClock,
      logger: options.logger,
    },
    { version: "eval" },
  );

  const started = await useCases.startAnalysis(fixture.pullRequest.url);
  if (!started.ok) return err(`${started.error.code}: ${started.error.message}`);
  const id = started.value.analysisId;

  let modelAsked = false;
  /** The analysis once nothing runs on it, after asking for the model once the code's is done. */
  const finished = async (): Promise<Analysis | null> => {
    const analysis = await store.getAnalysis(id);
    if (analysis === null || inProgress(analysis)) return null;
    if (!modelAsked && analysis.readingHistory) return null;
    if (modelAsked || !modelRunnable(analysis)) return analysis;
    modelAsked = true;
    const ran = await useCases.runModel(id);
    if (!ran.ok) throw new Error(`${ran.error.code}: ${ran.error.message}`);
    return null;
  };

  let unsubscribe = () => {};
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<Result<CaseRun, string>>((resolve, reject) => {
      const check = () =>
        finished().then(
          (analysis) => analysis && resolve(ok({ analysis, input: recorded.input() })),
          reject,
        );
      // No buffering in the events, so check once after subscribing too.
      unsubscribe = events.subscribe(id, (event) => {
        if (event.type === "done") check();
      });
      check();
      timer = setTimeout(
        () => resolve(err(`timed out after ${options.timeoutMs / 1000} s`)),
        options.timeoutMs,
      );
    });
  } finally {
    unsubscribe();
    clearTimeout(timer);
  }
};
