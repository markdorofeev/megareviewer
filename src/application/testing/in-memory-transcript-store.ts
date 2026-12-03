import type { AnalysisId, Timestamp, TranscriptId } from "../../domain/review/index.ts";
import type { Clock, TranscriptStore } from "../ports/index.ts";
import { FixedClock } from "./fixed-clock.ts";

export class InMemoryTranscriptStore implements TranscriptStore {
  private readonly analyses = new Map<
    AnalysisId,
    { written: Timestamp; texts: Map<TranscriptId, string> }
  >();

  private readonly clock: Clock;

  constructor(clock: Clock = new FixedClock()) {
    this.clock = clock;
  }

  async save(analysisId: AnalysisId, id: TranscriptId, text: string): Promise<boolean> {
    const analysis = this.analyses.get(analysisId) ?? {
      written: this.clock.now(),
      texts: new Map(),
    };
    analysis.written = this.clock.now();
    analysis.texts.set(id, text);
    this.analyses.set(analysisId, analysis);
    return true;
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
