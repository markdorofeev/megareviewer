import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Clock, Logger, TranscriptStore } from "../../application/ports/index.ts";
import { AnalysisId, type TranscriptId } from "../../domain/review/index.ts";

/**
 * Each analysis's transcripts in a folder of its own, a text file per call. A folder's time is the
 * clock's when it was last written to, which `forget` goes by.
 */
export const createFileTranscriptStore = ({
  dir,
  clock,
  logger,
}: {
  readonly dir: string;
  readonly clock: Clock;
  readonly logger: Logger;
}): TranscriptStore => {
  // The IDs are checked by their schemas, so neither can leave the folder.
  const fileOf = (analysisId: AnalysisId, id: TranscriptId) => join(dir, analysisId, `${id}.txt`);
  return {
    async save(analysisId, id, text) {
      try {
        const folder = join(dir, analysisId);
        await mkdir(folder, { recursive: true });
        await writeFile(fileOf(analysisId, id), text, { encoding: "utf8", mode: 0o600 });
        const now = new Date(clock.now());
        await utimes(folder, now, now);
        return true;
      } catch (error) {
        logger.warn("Couldn't write a transcript", { analysisId, id, error: String(error) });
        return false;
      }
    },

    async read(analysisId, id) {
      try {
        return await readFile(fileOf(analysisId, id), "utf8");
      } catch {
        return null;
      }
    },

    async forget(olderThan) {
      const names = await readdir(dir).catch(() => []);
      let forgotten = 0;
      for (const name of names) {
        if (!AnalysisId.safeParse(name).success) continue;
        const folder = join(dir, name);
        const { mtimeMs } = await stat(folder);
        if (mtimeMs >= Date.parse(olderThan)) continue;
        await rm(folder, { recursive: true, force: true });
        forgotten += 1;
      }
      return forgotten;
    },
  };
};
