import type { AnalysisId, Timestamp, TranscriptId } from "../../domain/review/index.ts";

/** The model calls' transcripts, a file each, kept for the reviewer to read from Run details. */
export interface TranscriptStore {
  /** Writes a call's transcript; false when it couldn't be written. */
  save(analysisId: AnalysisId, id: TranscriptId, text: string): Promise<boolean>;
  /** A transcript's text, or null when there's none. */
  read(analysisId: AnalysisId, id: TranscriptId): Promise<string | null>;
  /** Removes the analyses' transcripts written before then, and says how many analyses. */
  forget(olderThan: Timestamp): Promise<number>;
}
