import type { HunkId } from "../../domain/diff/index.ts";
import {
  type Analysis,
  type AnalysisError,
  type AnalysisId,
  type BeforeModel,
  classifyByRules,
  codeFlows,
  DEFAULT_FINDINGS_EFFORT,
  dataFlowContext,
  type Effort,
  type FilesFetched,
  following,
  joinParts,
  keepBeforeModel,
  MODEL_STAGES,
  type ModelRunOption,
  mapModelStages,
  modelFamily,
  type PullRequest,
  STEPS_STAGE,
  type StageName,
  type StageStatus,
} from "../../domain/review/index.ts";
import { ok, type Result } from "../../domain/shared/index.ts";
import type { AnalysisModel, GitHost, GuardrailAdvisor, MismatchLinker } from "../ports/index.ts";
import { askingWithSearch, runCodeSearch, searchCode } from "./code-search.ts";
import { type Collected, collect, type OnFilesFetched } from "./collect.ts";
import type { AppDeps } from "./deps.ts";
import type { UseCaseError } from "./errors.ts";
import { type GuardrailCall, runGuardrailCall } from "./guardrails.ts";
import { runGuidance } from "./guidance.ts";
import { historyForRun, logRunHistory, NO_RUN_HISTORY } from "./line-history.ts";
import { hasLinks, runLinkCall } from "./links.ts";
import { buildAnalysisInput, fitToModel } from "./model-input.ts";
import {
  askingFindingsFor,
  askingForTour,
  runFindings,
  runIntent,
  runSteps,
} from "./model-passes.ts";
import { prep } from "./prep.ts";
import { transcriptKeeper } from "./transcripts.ts";
import type { CheckoutAt } from "./unchanged-callers.ts";

type Patch = Partial<Analysis> | ((analysis: Analysis) => Partial<Analysis>);

/**
 * Keeps the analysis being built, saving it after every change and announcing every stage
 * status change. Changes apply to the latest state, so the parallel passes don't lose each
 * other's results, and one at a time with what they announce: of two ends close together, only
 * the one written last can find nothing left to follow, so `done` is said once.
 */
const createTracker = (deps: AppDeps, initial: Analysis) => {
  let analysis = initial;
  let lastStage: StageName = "collect";
  let writing: Promise<void> = Promise.resolve();
  /** Runs `write` after the writes before it, whether or not they failed. */
  const inTurn = (write: () => Promise<void>): Promise<void> => {
    const next = writing.then(write);
    writing = next.catch(() => {});
    return next;
  };
  const write = async (patch: Patch): Promise<void> => {
    const changes = typeof patch === "function" ? patch(analysis) : patch;
    analysis = { ...analysis, ...changes, updatedAt: deps.clock.now() };
    await deps.store.saveAnalysis(analysis);
  };
  const save = (patch: Patch): Promise<void> => inTurn(() => write(patch));
  /** The end of what ran, or an update while something else of the analysis is still to come. */
  const announceEnd = (stage: StageName) => {
    deps.events.emit(
      analysis.id,
      following(analysis)
        ? { type: "updated", stage, status: analysis.stages[stage] }
        : { type: "done" },
    );
  };
  const stageWrite = async (stage: StageName, status: StageStatus, patch: Patch) => {
    // A crash is the review's or the code's: the steps pass fails on its own.
    if (status === "running" && stage !== STEPS_STAGE) lastStage = stage;
    await write((current) => ({
      ...(typeof patch === "function" ? patch(current) : patch),
      stages: { ...current.stages, [stage]: status },
    }));
    deps.events.emit(analysis.id, { type: "updated", stage, status });
  };
  const setStage = (stage: StageName, status: StageStatus, patch: Patch = {}) =>
    inTurn(() => stageWrite(stage, status, patch));
  /**
   * Ends a stage that can be the run's last, the steps pass's: announced as any stage's end, and
   * then as the run's when nothing of it is left.
   */
  const endStage = (stage: StageName, status: StageStatus, patch: Patch) =>
    inTurn(async () => {
      await stageWrite(stage, status, patch);
      if (!following(analysis)) deps.events.emit(analysis.id, { type: "done" });
    });
  /** Collect is still running, but further along: announced so the page shows the count. */
  const setFilesFetched = (filesFetched: FilesFetched) =>
    inTurn(async () => {
      await write({ filesFetched });
      deps.events.emit(analysis.id, { type: "updated", stage: "collect", status: "running" });
    });
  /**
   * A complete analysis whose callers or line history come later says so in the same write, so the
   * events go on.
   */
  const finish = (error: AnalysisError | null, downloading = false, history = false) =>
    inTurn(async () => {
      await write({
        status: error === null ? "complete" : "failed",
        error,
        ...(error === null && downloading ? { checkout: "downloading" } : {}),
        ...(error === null && history ? { readingHistory: true } : {}),
      });
      announceEnd("prep");
    });
  /**
   * Ends a model run's review: its intent and findings. Passes it didn't reach go back to not run;
   * the analysis stays complete. While its guardrail call or its steps pass runs, the events go on,
   * so the page lands the review now and reads the rest when it ends.
   */
  const finishModel = (modelError: AnalysisError | null) =>
    inTurn(async () => {
      await write((current) => ({
        modelError,
        stages: mapModelStages(current.stages, (status) =>
          status === "pending" ? "skipped" : status,
        ),
      }));
      announceEnd("findings");
    });
  /** Ends a run's guardrail call, with what came of it, or as failed when the run crashed. */
  const finishGuardrails = (call: GuardrailCall | null) =>
    inTurn(async () => {
      if (analysis.guardrails !== "running") return;
      await write((current) => ({
        guardrails: call?.ok === true ? "done" : "failed",
        ...(call === null
          ? {}
          : {
              ...(call.ok ? { findings: call.findings } : {}),
              ...(current.guidance === null
                ? {}
                : { guidance: { ...current.guidance, checks: call.checks } }),
              ...adding({
                warnings: call.warnings.filter((warning) => !current.warnings.includes(warning)),
                usage: call.usage,
                modelCalls: call.modelCalls,
              })(current),
            }),
      }));
      announceEnd("findings");
    });
  return {
    get lastStage() {
      return lastStage;
    },
    get current() {
      return analysis;
    },
    save,
    setStage,
    endStage,
    setFilesFetched,
    finish,
    finishModel,
    finishGuardrails,
    fail: async (stage: StageName, failure: UseCaseError) => {
      await setStage(stage, "failed");
      await finish({ stage, ...failure });
    },
    failModel: async (stage: StageName, failure: UseCaseError) => {
      await setStage(stage, "failed");
      await finishModel({ stage, ...failure });
    },
  };
};

type Tracker = ReturnType<typeof createTracker>;

/** Appends to the analysis's warnings, usage and traced model calls, for patches. */
const adding =
  (added: {
    warnings?: readonly string[];
    usage?: Analysis["usage"];
    modelCalls?: Analysis["modelCalls"];
  }) =>
  (analysis: Analysis) => ({
    warnings: [...analysis.warnings, ...(added.warnings ?? [])],
    usage: [...analysis.usage, ...(added.usage ?? [])],
    modelCalls: [...analysis.modelCalls, ...(added.modelCalls ?? [])],
  });

/** What the code alone makes of a collected PR: proofs, risk from rules, and the code's flows. */
const prepare = async (deps: AppDeps, collected: Collected, checkout: CheckoutAt | null) => {
  const prepared = await prep(deps.parser, collected, checkout);
  const {
    proofs,
    parts,
    callGraph,
    callSites,
    definitionCalls,
    required,
    definitions,
    generated,
    unchangedCallers,
  } = prepared;
  const proofRisk = proofs.flatMap((proof) =>
    proof.hunkId === null
      ? []
      : [
          {
            hunkId: proof.hunkId,
            riskClass: "mechanical" as const,
            reason: proof.detail,
            source: "proof" as const,
          },
        ],
  );
  const ruleRisk = classifyByRules(collected.files, new Set(proofRisk.map((risk) => risk.hunkId)));
  // Ordered by the rules' risk.
  const skeleton = codeFlows({
    files: collected.files,
    required,
    parts,
    callGraph,
    risk: [...proofRisk, ...ruleRisk],
    definitions,
    generated,
  });
  const joined = joinParts(
    skeleton,
    parts,
    callGraph,
    unchangedCallers,
    callSites,
    definitionCalls,
  );
  return { prepared, proofRisk, ruleRisk, skeleton, joined };
};

/** The fields prep fills in, but its warnings. */
const preparedFields = ({
  prepared,
  proofRisk,
  ruleRisk,
  joined,
}: Awaited<ReturnType<typeof prepare>>) => ({
  proofs: prepared.proofs,
  ...joined,
  fileLinks: prepared.fileLinks,
  generated: [...prepared.generated].sort(),
  risk: [...proofRisk, ...ruleRisk],
});

/**
 * What the code's stages make of the PR, without saving or announcing anything: for taking a model
 * run off an analysis stored before what the code made was kept.
 */
export const codeFields = async (
  deps: AppDeps,
  host: GitHost,
  pullRequest: PullRequest,
  checkout: CheckoutAt | null,
): Promise<Result<Partial<Analysis> & Required<BeforeModel>, UseCaseError>> => {
  const collected = await collect(deps, host, pullRequest);
  if (!collected.ok) return collected;
  const { files, tickets, missingTicketKeys, warnings } = collected.value;
  const prepared = await prepare(deps, collected.value, checkout);
  return ok({
    files,
    tickets,
    missingTicketKeys,
    ...preparedFields(prepared),
    warnings: [...warnings, ...prepared.prepared.warnings, ...prepared.prepared.checkoutWarnings],
  });
};

/**
 * What a checkout adds to a PR the code's stages read without one. The parts the callers name are
 * the analysis's own, since prep is deterministic and a checkout changes nothing else in it.
 */
export const checkoutFields = async (
  deps: AppDeps,
  host: GitHost,
  pullRequest: PullRequest,
  checkout: CheckoutAt,
): Promise<Result<Pick<Analysis, "unchangedCallers" | "warnings">, UseCaseError>> => {
  const collected = await collect(deps, host, pullRequest);
  if (!collected.ok) return collected;
  const { prepared, joined } = await prepare(deps, collected.value, checkout);
  return ok({ unchangedCallers: joined.unchangedCallers, warnings: prepared.checkoutWarnings });
};

/**
 * Runs the code's stages on a saved, running analysis until it's complete or failed, leaving the
 * model's stages not run. With `downloading`, a complete one's callers are still to come, and with
 * `history` its line history. Never throws: a bug fails the analysis with code "internal".
 */
export const runPipeline = async (
  deps: AppDeps,
  host: GitHost,
  analysis: Analysis,
  pullRequest: PullRequest,
  checkout: CheckoutAt | null = null,
  downloading = false,
  history = false,
): Promise<void> => {
  const tracker = createTracker(deps, analysis);
  try {
    await codeStages(deps, host, pullRequest, checkout, { downloading, history }, tracker);
  } catch (error) {
    deps.logger.error("The analysis pipeline crashed", { analysisId: analysis.id, error });
    await tracker.fail(tracker.lastStage, {
      code: "internal",
      message: "megareviewer hit an internal error during the analysis",
    });
  }
};

const codeStages = async (
  deps: AppDeps,
  host: GitHost,
  pullRequest: PullRequest,
  checkout: CheckoutAt | null,
  later: { readonly downloading: boolean; readonly history: boolean },
  tracker: Tracker,
): Promise<void> => {
  await tracker.setStage("collect", "running");
  const collected = await collect(deps, host, pullRequest, tracker.setFilesFetched);
  if (!collected.ok) return tracker.fail("collect", collected.error);
  const { files, tickets, missingTicketKeys } = collected.value;
  await tracker.setStage("collect", "done", (analysis) => ({
    files,
    tickets,
    missingTicketKeys,
    ...adding({ warnings: collected.value.warnings })(analysis),
  }));

  await tracker.setStage("prep", "running");
  const prepared = await prepare(deps, collected.value, checkout);
  await tracker.setStage("prep", "done", (analysis) => ({
    ...preparedFields(prepared),
    ...adding({
      warnings: [...prepared.prepared.warnings, ...prepared.prepared.checkoutWarnings],
    })(analysis),
  }));
  for (const stage of MODEL_STAGES) await tracker.setStage(stage, "skipped");
  await tracker.finish(null, later.downloading, later.history);
};

/**
 * Runs the model's passes on a complete analysis, adding intent and findings to it. Collects and
 * preps again from the stored PR first: files come from the file cache, and prep is deterministic.
 * The passes read the reviewer's preferences and the
 * repository's guideline files, which the analysis keeps as the run's guidance. A run that asks for
 * the tour runs the steps pass beside them. A failure of the two is the analysis's `modelError`,
 * and the steps pass's is its `stepsError`; its status stays complete. Never throws.
 */
export const runModel = async (
  deps: AppDeps,
  host: GitHost,
  analysis: Analysis,
  pullRequest: PullRequest,
  run: {
    readonly model: AnalysisModel;
    readonly option: ModelRunOption;
    /** The option's guardrail call; null when its provider can't make it. */
    readonly advisor: GuardrailAdvisor | null;
    /** The option's link call, as `advisor`. */
    readonly linker: MismatchLinker | null;
    readonly tour?: boolean;
    /** Default: high. */
    readonly findingsEffort?: Effort;
  },
): Promise<void> => {
  const tracker = createTracker(deps, analysis);
  const findingsEffort = run.findingsEffort ?? DEFAULT_FINDINGS_EFFORT;
  const model = askingFindingsFor(run.model, findingsEffort);
  try {
    await tracker.save((current) => ({
      beforeModel: keepBeforeModel(current),
      modelError: null,
      modelOption: run.option,
      findingsEffort,
      codeSearch: null,
      guidance: null,
      guardrails: null,
      steps: null,
      stepsError: null,
      dataFlow: null,
      stages: {
        ...mapModelStages(current.stages, () => "pending"),
        steps: run.tour === true ? "pending" : "skipped",
      },
    }));
    await modelStages(
      deps,
      {
        model: run.tour === true ? askingForTour(model) : model,
        option: run.option,
        advisor: run.advisor,
        linker: run.linker,
      },
      run.tour === true,
      host,
      pullRequest,
      tracker,
    );
  } catch (error) {
    deps.logger.error("The model run crashed", { analysisId: analysis.id, error });
    await tracker.failModel(tracker.lastStage, {
      code: "internal",
      message: `megareviewer hit an internal error while ${modelFamily(run.option)} analyzed the pull request`,
    });
    await tracker.finishGuardrails(null);
  }
};

const noProgress: OnFilesFetched = async () => {};

/**
 * What a run's passes are given: the PR collected and prepped again from the stored PR, the
 * reviewer's guidance and the repository's guideline files as they are now, fitted to the model.
 * The guidance's warnings come apart from the fit's, which fails when even the hunks don't fit.
 */
export const readRunInput = async (
  deps: AppDeps,
  model: AnalysisModel,
  /** "Sonnet 5.5 through Claude Code", for the guidance's warnings. */
  name: string,
  host: GitHost,
  pullRequest: PullRequest,
  unchangedCallers: Analysis["unchangedCallers"],
  /** The analysis whose line history the run is given; none when left out. */
  analysisId: AnalysisId | null = null,
) => {
  const collected = await collect(deps, host, pullRequest, noProgress);
  if (!collected.ok) return collected;
  // The analysis holds what the checkout gave it, so it isn't read again.
  const { prepared } = await prepare(deps, collected.value, null);
  const read = await runGuidance(deps, pullRequest, { readsHarness: model.readsHarness, name });
  const history =
    analysisId === null
      ? NO_RUN_HISTORY
      : await historyForRun(deps, analysisId, collected.value.files);
  const fitted = await fitToModel(
    model,
    buildAnalysisInput({
      pullRequest,
      tickets: collected.value.tickets,
      files: collected.value.files,
      headContents: collected.value.headContents,
      prepared,
      unchangedCallers,
      guidance: read.input,
      harness: read.harness,
      lineHistory: history.input,
    }),
  );
  return ok({
    collected: collected.value,
    prepared,
    guidance: read.guidance,
    warnings: [...read.warnings, ...history.warnings],
    history: history.history,
    fitted,
  });
};

const modelStages = async (
  deps: AppDeps,
  {
    model: given,
    option,
    advisor,
    linker,
  }: {
    readonly model: AnalysisModel;
    readonly option: ModelRunOption;
    readonly advisor: GuardrailAdvisor | null;
    readonly linker: MismatchLinker | null;
  },
  tour: boolean,
  host: GitHost,
  pullRequest: PullRequest,
  tracker: Tracker,
): Promise<void> => {
  const run = `${option.provider}/${option.model}`;
  // Asked before the input is read, so delphi-code's load overlaps the reading and the intent pass.
  const codeSearch = await runCodeSearch(deps, pullRequest.ref.repo, tracker.current.id);
  await tracker.save({ codeSearch });
  const model =
    codeSearch?.status === "on"
      ? askingWithSearch(given, searchCode(deps, pullRequest.ref.repo, tracker.current.id, run))
      : given;
  const read = await readRunInput(
    deps,
    model,
    `${option.modelName} through ${option.providerName}`,
    host,
    pullRequest,
    tracker.current.unchangedCallers,
    tracker.current.id,
  );
  if (!read.ok) return tracker.failModel("intent", read.error);
  const { collected, prepared, guidance, fitted } = read.value;
  const { files } = collected;
  await tracker.save((analysis) => ({
    guidance,
    // A run tried again reads the same files: what it couldn't send is said once.
    ...adding({
      warnings: read.value.warnings.filter((warning) => !analysis.warnings.includes(warning)),
    })(analysis),
  }));
  if (!fitted.ok) return tracker.failModel("intent", fitted.error);
  const { input } = fitted.value;
  logRunHistory(deps.logger, tracker.current.id, run, input.lineHistory);
  // A history the run was given, for its citations; a block left out to fit leaves none to cite.
  const cited =
    input.lineHistory?.given === true && read.value.history !== null
      ? {
          history: read.value.history,
          block: input.lineHistory.block,
          analysisId: tracker.current.id,
          run,
        }
      : null;
  await tracker.save(adding({ warnings: fitted.value.warnings }));
  // Kept for a question about a point, which sends the passes' prefix again.
  await deps.transcripts.saveInput(tracker.current.id, {
    input,
    tour,
    reads: input.harness !== null,
    search: codeSearch?.status === "on",
  });

  const hunks = new Map(
    files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const knownHunks = new Set<HunkId>(hunks.keys());
  const passDeps = {
    ...deps,
    keepTranscript: transcriptKeeper(deps, tracker.current.id, option),
  };
  // The last of the review's passes to end says, in the same write, whether the guardrail call runs,
  // so the review's end is never announced as the run's.
  let ended = 0;
  const ending =
    (patch: (analysis: Analysis) => Partial<Analysis>) =>
    (analysis: Analysis): Partial<Analysis> => {
      const changes = patch(analysis);
      ended += 1;
      if (advisor === null || ended < MODEL_STAGES.length) return changes;
      const next = { ...analysis, ...changes };
      return next.findings.length > 0 ? { ...changes, guardrails: "running" } : changes;
    };

  for (const stage of MODEL_STAGES) await tracker.setStage(stage, "running");
  if (tour) await tracker.setStage(STEPS_STAGE, "running");
  // The intent pass writes the PR to the prompt cache; the findings and steps passes start once
  // it's there, to read it rather than write it again. A transport that can't tell starts them at
  // the intent's end.
  const { promise: cached, resolve: cacheWritten } = Promise.withResolvers<void>();
  const intentRun = runIntent(model, input, knownHunks, passDeps, cacheWritten, guidance).then(
    async (result) => {
      cacheWritten();
      await tracker.setStage(
        "intent",
        result.outcome.ok ? "done" : "failed",
        ending((analysis) => ({
          ...(result.outcome.ok ? { intent: result.outcome.value } : {}),
          ...adding(result)(analysis),
        })),
      );
      return result.outcome;
    },
  );
  const inCache = Promise.race([cached, intentRun]);
  // The findings read no other pass's answer. Once both they and the intent have answered, the
  // link call says which finding shows which mismatch, and the findings' stage ends with it, so
  // the review lands with the links.
  const findingsRun = inCache.then(async () => {
    // The findings written so far, said and not stored: they're the model's words before the checks.
    const analysisId = tracker.current.id;
    const result = await runFindings(
      model,
      input,
      hunks,
      passDeps,
      guidance,
      (findings) => deps.events.emit(analysisId, { type: "progress", findings }),
      cited,
    );
    const intent = await intentRun;
    const linked =
      result.outcome.ok &&
      intent.ok &&
      linker !== null &&
      hasLinks(intent.value, result.outcome.value)
        ? await runLinkCall(passDeps, linker, intent.value, result.outcome.value, hunks)
        : null;
    await tracker.setStage(
      "findings",
      result.outcome.ok ? "done" : "failed",
      ending((analysis) => ({
        ...(result.outcome.ok ? { findings: linked?.findings ?? result.outcome.value } : {}),
        ...adding({
          warnings: result.warnings,
          usage: [...result.usage, ...(linked?.usage ?? [])],
          modelCalls: [...result.modelCalls, ...(linked?.modelCalls ?? [])],
        })(analysis),
      })),
    );
    return result.outcome;
  });
  // The review is the intent and the findings: it ends, and the guardrail call starts, without
  // waiting for the tour.
  const review = Promise.all([intentRun, findingsRun]).then(async ([intent, findings]) => {
    // What finished stays; the first failure is the run's error.
    const failure = [
      { stage: "intent" as const, outcome: intent },
      { stage: "findings" as const, outcome: findings },
    ].find(({ outcome }) => !outcome.ok);
    await tracker.finishModel(
      failure === undefined || failure.outcome.ok
        ? null
        : { stage: failure.stage, code: "model-error", message: failure.outcome.error.message },
    );
    const passed = tracker.current;
    if (advisor === null || passed.guardrails !== "running") return;
    await tracker.finishGuardrails(
      await runGuardrailCall(
        passDeps,
        advisor,
        pullRequest,
        files.map((file) => file.path),
        hunks,
        passed.findings,
      ),
    );
  });
  // The tour is optional to the run: its failure, a crash among them, is its own, never the run's.
  const tourRun = tour
    ? inCache
        .then(() =>
          runSteps(
            model,
            input,
            {
              hunks,
              mechanical: new Set(prepared.proofs.flatMap((proof) => proof.hunkId ?? [])),
            },
            dataFlowContext({
              files,
              callGraph: prepared.callGraph,
              definitionCalls: prepared.definitionCalls,
              fileLinks: prepared.fileLinks,
            }),
            passDeps,
            guidance,
          ),
        )
        .then(
          (result) =>
            // Its own fields only, added to the latest state: nothing the review wrote changes.
            tracker.endStage(STEPS_STAGE, result.outcome.ok ? "done" : "failed", (analysis) => ({
              steps: result.outcome.ok ? result.outcome.value : [],
              dataFlow: result.flow,
              stepsError: result.outcome.ok
                ? null
                : {
                    stage: STEPS_STAGE,
                    code: "model-error",
                    message: result.outcome.error.message,
                  },
              ...adding(result)(analysis),
            })),
          async (error: unknown) => {
            deps.logger.error("The steps pass crashed", { analysisId: tracker.current.id, error });
            await tracker.endStage(STEPS_STAGE, "failed", {
              stepsError: {
                stage: STEPS_STAGE,
                code: "internal",
                message: `megareviewer hit an internal error while ${modelFamily(option)} wrote the tour`,
              },
            });
          },
        )
    : null;
  // A run is over, and its callers can be written, once both have ended, a crash of the review's
  // too.
  const [reviewed] = await Promise.allSettled([review, tourRun]);
  if (reviewed.status === "rejected") throw reviewed.reason;
};
