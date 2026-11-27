import { z } from "zod";
import { type Hunk, HunkId, hunkHasLine } from "../diff/index.ts";

/** Lines of one hunk, `startLine` to `line`: new is the head side, old the base. */
export const PointLines = z
  .object({
    hunkId: HunkId,
    side: z.enum(["new", "old"]),
    startLine: z.number().int().positive(),
    line: z.number().int().positive(),
  })
  .readonly()
  .refine((lines) => lines.startLine <= lines.line, {
    message: "startLine must not come after line",
  });
export type PointLines = z.infer<typeof PointLines>;

/**
 * Lines as the model writes them, checked only for what the sent schema says: the hunk is any
 * string and the numbers any integers, until they're resolved against the analysis's hunks.
 */
export const DraftLines = z
  .object({
    hunkId: z.string(),
    side: z.enum(["new", "old"]),
    startLine: z.number().int(),
    line: z.number().int(),
  })
  .readonly();
export type DraftLines = z.infer<typeof DraftLines>;

/** The lines on `hunk`, when it shows both ends on their side and they're in order; else null. */
export const linesOn = (lines: DraftLines, hunk: Hunk): PointLines | null =>
  lines.startLine <= lines.line &&
  hunkHasLine(hunk, lines.side, lines.startLine) &&
  hunkHasLine(hunk, lines.side, lines.line)
    ? { hunkId: hunk.id, side: lines.side, startLine: lines.startLine, line: lines.line }
    : null;
