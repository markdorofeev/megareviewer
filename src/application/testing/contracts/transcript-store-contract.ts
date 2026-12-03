import { beforeEach, describe, expect, it } from "vitest";
import { AnalysisId, TranscriptId } from "../../../domain/review/index.ts";
import type { TranscriptStore } from "../../ports/index.ts";
import { FixedClock } from "../fixed-clock.ts";

const analysis = AnalysisId.parse("a_0123456789abcdef");
const other = AnalysisId.parse("a_fedcba9876543210");
const intent = TranscriptId.parse("intent-1-1767225600000");
const findings = TranscriptId.parse("findings-2-1767225601000");
const DAY_MS = 24 * 60 * 60 * 1000;

/** `setup` gets the clock the store reads when it writes. */
export const describeTranscriptStoreContract = (
  name: string,
  setup: (clock: FixedClock) => TranscriptStore | Promise<TranscriptStore>,
): void => {
  describe(`TranscriptStore contract: ${name}`, () => {
    let clock: FixedClock;
    let store: TranscriptStore;
    beforeEach(async () => {
      clock = new FixedClock("2026-01-01T00:00:00.000Z");
      store = await setup(clock);
    });

    it("has no transcript it wasn't given", async () => {
      expect(await store.read(analysis, intent)).toBeNull();
    });

    it("gives back a transcript whole", async () => {
      const text = `intent, attempt 1\n\n━━ System ━━\n${"line\n".repeat(50_000)}✓ “quoted”\n`;
      expect(await store.save(analysis, intent, text)).toBe(true);
      expect(await store.read(analysis, intent)).toBe(text);
    });

    it("keeps transcripts apart by analysis and by call", async () => {
      await store.save(analysis, intent, "one");
      await store.save(analysis, findings, "two");
      await store.save(other, intent, "three");
      expect(await store.read(analysis, intent)).toBe("one");
      expect(await store.read(analysis, findings)).toBe("two");
      expect(await store.read(other, intent)).toBe("three");
      expect(await store.read(other, findings)).toBeNull();
    });

    it("forgets the analyses last written to before the date", async () => {
      await store.save(analysis, intent, "old");
      clock.advance(10 * DAY_MS);
      await store.save(other, intent, "new");
      const cutoff = new Date(Date.parse(clock.now()) - 5 * DAY_MS).toISOString();
      expect(await store.forget(cutoff)).toBe(1);
      expect(await store.read(analysis, intent)).toBeNull();
      expect(await store.read(other, intent)).toBe("new");
    });

    it("keeps an analysis written to again since", async () => {
      await store.save(analysis, intent, "first");
      clock.advance(10 * DAY_MS);
      await store.save(analysis, findings, "later");
      const cutoff = new Date(Date.parse(clock.now()) - 5 * DAY_MS).toISOString();
      expect(await store.forget(cutoff)).toBe(0);
      expect(await store.read(analysis, intent)).toBe("first");
    });
  });
};
