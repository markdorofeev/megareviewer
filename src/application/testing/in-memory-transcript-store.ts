import type { AnalysisId, Timestamp, TranscriptId } from "../../domain/review/index.ts";
import type { Clock, KeptInput, TranscriptStore } from "../ports/index.ts";
import { FixedClock } from "./fixed-clock.ts";

export class InMemoryTranscriptStore implements TranscriptStore {
  private readonly analyses = new Map<
    AnalysisId,
    { written: Timestamp; texts: Map<TranscriptId, string>; input: KeptInput | null }
  >();

  private readonly clock: Clock;

  constructor(clock: Clock = new FixedClock()) {
    this.clock = clock;
  }

  private written(analysisId: AnalysisId) {
    const analysis = this.analyses.get(analysisId) ?? {
      written: this.clock.now(),
      texts: new Map<TranscriptId, string>(),
      input: null,
    };
    analysis.written = this.clock.now();
    this.analyses.set(analysisId, analysis);
    return analysis;
  }

  async save(analysisId: AnalysisId, id: TranscriptId, text: string): Promise<boolean> {
    this.written(analysisId).texts.set(id, text);
    return true;
  }

  async saveInput(analysisId: AnalysisId, kept: KeptInput): Promise<boolean> {
    this.written(analysisId).input = kept;
    return true;
  }

  async readInput(analysisId: AnalysisId): Promise<KeptInput | null> {
    return this.analyses.get(analysisId)?.input ?? null;
  }

  async read(analysisId: AnalysisId, id: TranscriptId): Promise<string | null> {
    return this.analyses.get(analysisId)?.texts.get(id) ?? null;
  }

  async forget(olderThan: Timestamp): Promise<number> {
    let forgotten = 0;
    for (const [analysisId, { written }] of this.analyses) {
      if (Date.parse(written) >= Date.parse(olderThan)) continue;
      this.analyses.delete(analysisId);
      forgotten += 1;
    }
    return forgotten;
  }
}
