import { z } from "zod";
import type { HarnessRead } from "../../../domain/review/index.ts";
import { NOT_IN_HARNESS } from "./refusal.ts";

const LineNumber = z.number().int().positive().nullish();
const LinesInput = z.object({ first_line: LineNumber, last_line: LineNumber });
const AskedLines = z.object({ first_line: z.unknown(), last_line: z.unknown() }).partial();

export type ServedFile =
  | { readonly text: string; readonly read: HarnessRead }
  | { readonly refused: string; readonly read: HarnessRead };

/** "lines 300–400", "line 300 onward" or "lines up to 40": what a refused range asked for, as given. */
const askedOf = (lines: unknown): string => {
  const asked = AskedLines.safeParse(lines).data ?? {};
  const first = asked.first_line ?? null;
  const last = asked.last_line ?? null;
  const show = (line: unknown): string => JSON.stringify(line) ?? String(line);
  if (first === null) return `lines up to ${show(last)}`;
  if (last === null) return `line ${show(first)} onward`;
  return `lines ${show(first)}–${show(last)}`;
};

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
  const refused = (problem: string, reason: string): ServedFile => ({
    refused: problem,
    read: {
      path,
      fromLine: null,
      toLine: null,
      outcome: "refused",
      round,
      tool: "read",
      reason,
    },
  });
  const content = files.get(path);
  if (content === undefined)
    return refused(`${path} isn't one of the files to read.`, NOT_IN_HARNESS);

  const all = content.replace(/\n$/, "").split("\n");
  const range = LinesInput.safeParse(lines);
  const first = range.data?.first_line ?? 1;
  const last = Math.min(range.data?.last_line ?? all.length, all.length);
  if (!range.success || first > last) {
    return refused(
      `${path} has no such lines: its lines are 1 to ${all.length}.`,
      `it asked for ${askedOf(lines)}, and the file's lines are 1 to ${all.length}`,
    );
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
    },
  };
};
