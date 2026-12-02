import { z } from "zod";
import type { HarnessRead } from "../../../domain/review/index.ts";

const LineNumber = z.number().int().positive().nullish();
const LinesInput = z.object({ first_line: LineNumber, last_line: LineNumber });

export type ServedFile =
  | { readonly text: string; readonly read: HarnessRead }
  | { readonly refused: string; readonly read: HarnessRead };

/**
 * One read of a file of the harness in the pass's `round`th round, answered from the run's files:
 * what was asked for, or why it can't have it. `lines` is the model's, so untrusted.
 */
export const readHarnessFile = (
  files: ReadonlyMap<string, string>,
  path: string,
  lines: unknown,
  round: number,
): ServedFile => {
  const refused = (problem: string): ServedFile => ({
    refused: problem,
    read: {
      path,
      fromLine: null,
      toLine: null,
      outcome: "refused",
      round,
      tool: "read",
      reason: problem,
    },
  });
  const content = files.get(path);
  if (content === undefined) return refused(`${path} isn't one of the files to read.`);

  const all = content.replace(/\n$/, "").split("\n");
  const range = LinesInput.safeParse(lines);
  const first = range.data?.first_line ?? 1;
  const last = Math.min(range.data?.last_line ?? all.length, all.length);
  if (!range.success || first > last) {
    return refused(`${path} has no such lines: its lines are 1 to ${all.length}.`);
  }
  const text = all.slice(first - 1, last).join("\n");
  const whole = first === 1 && last === all.length;
  // The API refuses a text that's only whitespace.
  const given = text.trim() === "" ? "(blank)" : text;
  return {
    text: given,
    read: {
      path,
      fromLine: whole ? null : first,
      toLine: whole ? null : last,
      outcome: "read",
      round,
      tool: "read",
      chars: given.length,
    },
  };
};
