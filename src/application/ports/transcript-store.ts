import type { AnalysisId, Timestamp, TranscriptId } from "../../domain/review/index.ts";
import type { KeptInput } from "./clarifier.ts";

/**
 * The model calls' transcripts, a file each, kept for the reviewer to read from Run details, and
 * beside them the input the run's passes were given, which a question about a point sends again.
 */
export interface TranscriptStore {
  /** Writes a call's transcript; false when it couldn't be written. */
  save(analysisId: AnalysisId, id: TranscriptId, text: string): Promise<boolean>;
  /** A transcript's text, or null when there's none. */
  read(analysisId: AnalysisId, id: TranscriptId): Promise<string | null>;
  /** Writes the run's input, in place of the one kept before; false when it couldn't be written. */
  saveInput(analysisId: AnalysisId, kept: KeptInput): Promise<boolean>;
  /** The run's input, or null when none was kept or it no longer parses. */
  readInput(analysisId: AnalysisId): Promise<KeptInput | null>;
  /** Removes the analyses' transcripts and inputs written before then, and says how many analyses. */
  forget(olderThan: Timestamp): Promise<number>;
}
