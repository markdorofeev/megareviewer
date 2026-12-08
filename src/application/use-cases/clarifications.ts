import {
  type Analysis,
  type AnalysisId,
  answeringOn,
  type Clarification,
  clarificationId,
  conversationOf,
  type ModelCall,
  type ModelOption,
  nextOrder,
  type PointId,
  pointsOf,
  reviewInProgress,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  ClarificationOutput,
  ClarifiedPoint,
  Clarifier,
  KeptInput,
  PassError,
} from "../ports/index.ts";
import { modelOptions } from "./analyses.ts";
import { ranWithSearch } from "./code-search.ts";
import type { AppDeps } from "./deps.ts";
import { appError, type UseCaseError } from "./errors.ts";
import { hostFor } from "./hosts.ts";
import { readRunInput } from "./run-pipeline.ts";
import { transcriptCatcher, transcriptKeeper } from "./transcripts.ts";

/** Said on a call whose input was read again: its prefix isn't the run's, so nothing was cached. */
export const REBUILT_INPUT =
  "The run's input wasn't kept, so it was read again from the pull request: the question didn't read it from the prompt cache";

export const INTERRUPTED = "megareviewer stopped before the answer came: ask again";

/** The point as the question's message carries it, or null for one the analysis doesn't have. */
export const clarifiedPoint = (analysis: Analysis, pointId: PointId): ClarifiedPoint | null => {
  const point = pointsOf(analysis).find((one) => one.id === pointId);
  if (point === undefined) return null;
  if (
    point.type !== null &&
    point.severity !== null &&
    point.lines !== null &&
    point.path !== null
  ) {
    return {
      kind: "finding",
      title: point.title,
      explanation: point.explanation,
      type: point.type,
      severity: point.severity,
      path: point.path,
      side: point.lines.side,
      startLine: point.lines.startLine,
      line: point.lines.line,
      suggestion: point.suggestion,
      mismatch: point.mismatch,
    };
  }
  const mismatch = analysis.intent?.mismatches[Number(pointId.slice(1)) - 1];
  if (!pointId.startsWith("m") || mismatch === undefined) return null;
  const paths = new Map(
    analysis.files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, file.path] as const)),
  );
  return {
    kind: "mismatch",
    mismatchKind: mismatch.kind,
    description: mismatch.description,
    paths: [...new Set(mismatch.hunkIds.flatMap((id) => paths.get(id) ?? []))],
  };
};

/** The point's question is on, the option its run used, and what answers on it. */
interface Asking {
  readonly analysis: Analysis;
  readonly option: ModelOption;
  readonly clarifier: Clarifier;
  readonly point: ClarifiedPoint;
}

/**
 * Asking Claude about a point of a run. Each question is a model call of its own, on the run's
 * option, with the input its passes were given; it runs apart from the request that asked it, so a
 * page closed meanwhile doesn't stop it, and its answer streams through the clarification events.
 */
export const createClarificationUseCases = (deps: AppDeps) => {
  /** Points with a question being written down, between the check and the write. */
  const asking = new Set<string>();

  const check = async (id: AnalysisId, pointId: PointId): Promise<Result<Asking, UseCaseError>> => {
    const analysis = await deps.store.getAnalysis(id);
    if (analysis === null) return err(appError("not-found", `No analysis ${id}`));
    // A run still going will replace its points, and their conversations with them.
    if (analysis.status !== "complete" || reviewInProgress(analysis)) {
      return err(appError("analysis-not-complete", "The review hasn't landed yet"));
    }
    const point = clarifiedPoint(analysis, pointId);
    if (point === null) return err(appError("not-found", `No point ${pointId} in analysis ${id}`));
    const run = analysis.modelOption;
    if (run === null) {
      return err(appError("bad-request", "No model has analyzed this pull request"));
    }
    const { options } = await modelOptions(deps);
    const option = options.find(
      (candidate) => candidate.provider === run.provider && candidate.model === run.model,
    );
    const name = `${run.modelName} through ${run.providerName}`;
    if (option === undefined || !option.available) {
      const reason = option?.reason ?? "megareviewer doesn't know it any more";
      return err(appError("model-unavailable", `${name} can't run: ${reason}`));
    }
    const clarifier = deps.models.clarifier(option.id);
    if (clarifier === null) {
      return err(appError("model-unavailable", `${name} can't answer questions`));
    }
    return ok({ analysis, option, clarifier, point });
  };

  /** The run's kept input, or one read again as the run read it, and whether it was. */
  const inputOf = async (
    analysis: Analysis,
    option: ModelOption,
  ): Promise<Result<{ kept: KeptInput; rebuilt: boolean }, UseCaseError>> => {
    const kept = await deps.transcripts.readInput(analysis.id);
    if (kept !== null) return ok({ kept, rebuilt: false });
    const model = deps.models.model(option.id);
    const host = hostFor(deps, analysis.key.ref.repo.host);
    if (!host.ok) return host;
    if (model === null || analysis.pullRequest === null) {
      return err(appError("model-unavailable", `${option.modelName} can't run`));
    }
    const read = await readRunInput(
      deps,
      model,
      `${option.modelName} through ${option.providerName}`,
      host.value,
      analysis.pullRequest,
      analysis.unchangedCallers,
    );
    if (!read.ok) return read;
    const { fitted } = read.value;
    if (!fitted.ok) return fitted;
    const { input } = fitted.value;
    const tour = analysis.stages.steps !== "skipped";
    return ok({
      kept: { input, tour, reads: input.harness !== null, search: ranWithSearch(analysis) },
      rebuilt: true,
    });
  };

  /** Answers the clarification and writes what came of it, unless the run was removed meanwhile. */
  const answer = async (
    { analysis, option, clarifier, point }: Asking,
    asked: Clarification,
    earlier: ReturnType<typeof conversationOf>,
  ): Promise<void> => {
    const { id } = analysis;
    const startedAt = deps.clock.now();
    const began = Date.parse(startedAt);
    const transcript = transcriptCatcher();
    const input = await inputOf(analysis, option);
    let called: Result<ClarificationOutput, PassError | UseCaseError>;
    if (input.ok) {
      called = await clarifier.clarify(
        input.value.kept.input,
        {
          tour: input.value.kept.tour,
          reads: input.value.kept.reads,
          search: input.value.kept.search,
        },
        point,
        earlier,
        asked.question,
        {
          onPartial: (text) => deps.clarificationEvents.emit(asked.id, { type: "text", text }),
          onTranscript: transcript.onTranscript,
        },
      );
    } else {
      called = input;
    }
    const endedAt = deps.clock.now();
    const failure = called.ok ? null : called.error;
    const modelError = failure !== null && "kind" in failure ? failure : null;
    const call: ModelCall = {
      pass: "clarification",
      attempt: 1,
      startedAt,
      durationMs: Math.max(0, Date.parse(endedAt) - began),
      outcome: called.ok ? "ok" : "failed",
      problems: input.ok && input.value.rebuilt ? [REBUILT_INPUT] : [],
      error: modelError === null ? null : { kind: modelError.kind, message: modelError.message },
      reads: (called.ok ? called.value.reads : modelError?.reads) ?? [],
      ...(input.ok && input.value.kept.reads
        ? { reader: "on" as const, readable: input.value.kept.input.harness?.contents.size ?? 0 }
        : {}),
      ...((called.ok ? called.value.session : modelError?.session) === undefined
        ? {}
        : { session: called.ok ? called.value.session : modelError?.session }),
    };
    const kept = await transcriptKeeper(deps, id, option)(call, transcript.caught());
    const ended: Clarification = {
      ...asked,
      answer: called.ok ? called.value.answer : null,
      state: called.ok ? "answered" : "failed",
      error: failure === null ? null : failure.message,
      endedAt,
      call: kept,
      usage: called.ok
        ? { pass: "clarification", ...called.value.usage, startedAt, durationMs: kept.durationMs }
        : null,
    };
    const still = await deps.store.getClarifications(id);
    if (still.some((one) => one.id === asked.id)) await deps.store.saveClarification(id, ended);
    deps.clarificationEvents.emit(asked.id, { type: "ended", clarification: ended });
    if (called.ok) {
      deps.logger.info("Answered a question about a point", {
        analysisId: id,
        pointId: asked.pointId,
        ...called.value.usage,
      });
    } else {
      deps.logger.warn("Couldn't answer a question about a point", {
        analysisId: id,
        pointId: asked.pointId,
        message: ended.error,
      });
    }
  };

  return {
    /**
     * Asks about one of the run's points: writes the question as answering and answers with it,
     * then answers it apart from the request. One question at a time per point.
     */
    async askAboutPoint(
      id: AnalysisId,
      pointId: PointId,
      question: string,
    ): Promise<Result<Clarification, UseCaseError>> {
      const checked = await check(id, pointId);
      if (!checked.ok) return checked;
      const key = `${id}/${pointId}`;
      const busy = appError("conflict", "Claude is still answering a question about this point");
      // No await between this check and the add, so two requests can't both ask.
      if (asking.has(key)) return err(busy);
      asking.add(key);
      try {
        const kept = await deps.store.getClarifications(id);
        if (answeringOn(kept, pointId)) return err(busy);
        const order = nextOrder(kept, pointId);
        const asked: Clarification = {
          id: clarificationId(id, pointId, order),
          pointId,
          order,
          question,
          answer: null,
          state: "answering",
          error: null,
          askedAt: deps.clock.now(),
          endedAt: null,
          call: null,
          usage: null,
        };
        await deps.store.saveClarification(id, asked);
        void answer(checked.value, asked, conversationOf(kept, pointId)).catch(
          async (error: unknown) => {
            deps.logger.error("Answering a question crashed", { analysisId: id, error });
            const failed: Clarification = {
              ...asked,
              state: "failed",
              error: "megareviewer hit an internal error while answering",
              endedAt: deps.clock.now(),
            };
            await deps.store.saveClarification(id, failed).catch(() => {});
            deps.clarificationEvents.emit(asked.id, { type: "ended", clarification: failed });
          },
        );
        return ok(asked);
      } finally {
        asking.delete(key);
      }
    },

    /** A clarification as it's stored, for its events route. */
    async getClarification(
      id: AnalysisId,
      clarification: Clarification["id"],
    ): Promise<Result<Clarification, UseCaseError>> {
      const found = (await deps.store.getClarifications(id)).find(
        (one) => one.id === clarification,
      );
      return found === undefined
        ? err(appError("not-found", `No clarification ${clarification} in analysis ${id}`))
        : ok(found);
    },

    /** Fails the questions an earlier exit left answering. Call once at startup. */
    failInterruptedClarifications: (): Promise<number> =>
      deps.store.failAnsweringClarifications(deps.clock.now(), INTERRUPTED),
  };
};
