import {
  type AnalysisId,
  type ModelCall,
  type ModelRunOption,
  renderTranscript,
  type Transcript,
  type TranscriptId,
  transcriptIdOf,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { AppDeps } from "./deps.ts";
import { appError, type UseCaseError } from "./errors.ts";

/**
 * Keeps a call's transcript and gives the call back naming it, or as it was when the transport
 * gave none or the file couldn't be written. Never throws: a run doesn't fail for its transcript.
 */
export type KeepTranscript = (
  call: ModelCall,
  transcript: Transcript | null,
  /** The call's place among calls of its kind started together; see `transcriptIdOf`. */
  place?: number,
) => Promise<ModelCall>;

export const transcriptKeeper =
  (
    { transcripts, logger }: Pick<AppDeps, "transcripts" | "logger">,
    analysisId: AnalysisId,
    option: ModelRunOption | null,
  ): KeepTranscript =>
  async (call, transcript, place) => {
    if (transcript === null) return call;
    const id = transcriptIdOf(call, place);
    const text = renderTranscript(
      {
        pass: call.pass,
        attempt: call.attempt,
        startedAt: call.startedAt,
        durationMs: call.durationMs,
        model: option?.modelName ?? null,
        outcome: call.outcome,
        problems: call.problems,
        error: call.error?.message ?? null,
      },
      transcript,
    );
    const saved = await transcripts.save(analysisId, id, text).catch(() => false);
    if (saved) return { ...call, transcript: id };
    logger.warn("A model call's transcript couldn't be written", {
      analysisId,
      pass: call.pass,
      attempt: call.attempt,
    });
    return call;
  };

/** Calls the transport's transcript is handed to, to keep after the call has its record. */
export const transcriptCatcher = () => {
  const caught: { transcript: Transcript | null } = { transcript: null };
  return {
    onTranscript: (transcript: Transcript) => {
      caught.transcript = transcript;
    },
    caught: (): Transcript | null => caught.transcript,
  };
};

/** A kept transcript's text. */
export const getTranscript =
  ({ transcripts }: Pick<AppDeps, "transcripts">) =>
  async (analysisId: AnalysisId, id: TranscriptId): Promise<Result<string, UseCaseError>> => {
    const text = await transcripts.read(analysisId, id);
    return text === null ? err(appError("not-found", "No such transcript")) : ok(text);
  };

const TRANSCRIPTS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** Removes the transcripts of analyses run more than 30 days ago. Call once at startup. */
export const forgetOldTranscripts = ({
  transcripts,
  clock,
}: Pick<AppDeps, "transcripts" | "clock">): Promise<number> =>
  transcripts.forget(new Date(Date.parse(clock.now()) - TRANSCRIPTS_KEPT_MS).toISOString());
