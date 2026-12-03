import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  describeTranscriptStoreContract,
  FixedClock,
  RecordingLogger,
} from "../../application/testing/index.ts";
import { AnalysisId, TranscriptId } from "../../domain/review/index.ts";
import { createFileTranscriptStore } from "./file-transcript-store.ts";

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "transcripts-"));
  made.push(dir);
  return dir;
};

describeTranscriptStoreContract("files", (clock) =>
  createFileTranscriptStore({
    dir: join(folder(), "transcripts"),
    clock,
    logger: new RecordingLogger(),
  }),
);

const analysis = AnalysisId.parse("a_0123456789abcdef");
const intent = TranscriptId.parse("intent-1-1767225600000");

describe("createFileTranscriptStore", () => {
  it("writes a call's transcript as a text file only its owner reads", async () => {
    const dir = folder();
    const store = createFileTranscriptStore({
      dir,
      clock: new FixedClock(),
      logger: new RecordingLogger(),
    });
    await store.save(analysis, intent, "hello");
    expect(readdirSync(join(dir, analysis))).toEqual([`${intent}.txt`]);
    expect(statSync(join(dir, analysis, `${intent}.txt`)).mode & 0o777).toBe(0o600);
  });

  it("says a transcript it couldn't write wasn't kept, and logs why", async () => {
    const dir = folder();
    // A file where the folder should be.
    writeFileSync(join(dir, analysis), "");
    const logger = new RecordingLogger();
    const store = createFileTranscriptStore({ dir, clock: new FixedClock(), logger });
    expect(await store.save(analysis, intent, "hello")).toBe(false);
    expect(logger.entries.map((entry) => entry.message)).toEqual(["Couldn't write a transcript"]);
  });

  it("leaves a folder that isn't an analysis's alone, and forgets nothing before there's a folder", async () => {
    const dir = folder();
    mkdirSync(join(dir, "notes"));
    const store = createFileTranscriptStore({
      dir,
      clock: new FixedClock(),
      logger: new RecordingLogger(),
    });
    expect(await store.forget("2030-01-01T00:00:00.000Z")).toBe(0);
    expect(readdirSync(dir)).toEqual(["notes"]);
    const missing = createFileTranscriptStore({
      dir: join(dir, "none"),
      clock: new FixedClock(),
      logger: new RecordingLogger(),
    });
    expect(await missing.forget("2030-01-01T00:00:00.000Z")).toBe(0);
  });
});
