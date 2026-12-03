import { describe, expect, it } from "vitest";
import { AnalysisId, type ModelCall, TranscriptId } from "../../domain/review/index.ts";
import { FixedClock, InMemoryTranscriptStore, RecordingLogger } from "../testing/index.ts";
import { forgetOldTranscripts, transcriptKeeper } from "./transcripts.ts";

const analysisId = AnalysisId.parse("a_0123456789abcdef");
const call: ModelCall = {
  pass: "intent",
  attempt: 1,
  startedAt: "2026-12-03T10:00:00.000Z",
  durationMs: 1_000,
  outcome: "ok",
  problems: [],
  error: null,
  reads: [],
};
const transcript = { transport: "Fake", entries: [{ kind: "user" as const, text: "hi" }] };

describe("transcriptKeeper", () => {
  it("gives the call back as it was when the transport gave no transcript", async () => {
    const transcripts = new InMemoryTranscriptStore();
    const keep = transcriptKeeper({ transcripts, logger: new RecordingLogger() }, analysisId, null);
    expect(await keep(call, null)).toBe(call);
  });

  it("keeps the call when the store throws, and says so in the log", async () => {
    const transcripts = new InMemoryTranscriptStore();
    transcripts.save = () => Promise.reject(new Error("disk full"));
    const logger = new RecordingLogger();
    const keep = transcriptKeeper({ transcripts, logger }, analysisId, null);
    expect(await keep(call, transcript)).toBe(call);
    expect(logger.entries.map((entry) => entry.message)).toEqual([
      "A model call's transcript couldn't be written",
    ]);
  });

  it("writes an unknown model when the run's option isn't known", async () => {
    const transcripts = new InMemoryTranscriptStore();
    const keep = transcriptKeeper({ transcripts, logger: new RecordingLogger() }, analysisId, null);
    const kept = await keep(call, transcript);
    expect(kept.transcript).toBe("intent-1-1796292000000");
    expect(
      await transcripts.read(analysisId, TranscriptId.parse("intent-1-1796292000000")),
    ).toContain("Model: unknown, through Fake");
  });
});

describe("forgetOldTranscripts", () => {
  it("forgets the analyses whose transcripts were written more than 30 days ago", async () => {
    const clock = new FixedClock("2026-12-03T10:00:00.000Z");
    const transcripts = new InMemoryTranscriptStore(clock);
    const id = TranscriptId.parse("intent-1-1796292000000");
    await transcripts.save(analysisId, id, "old");
    clock.advance(31 * 24 * 60 * 60 * 1000);
    expect(await forgetOldTranscripts({ transcripts, clock })).toBe(1);
    expect(await transcripts.read(analysisId, id)).toBeNull();
  });
});
