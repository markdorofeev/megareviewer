import { z } from "zod";
import type { InputHarness } from "../../../application/ports/index.ts";
import type { HarnessRead, ModelPass } from "../../../domain/review/index.ts";
import { readHarnessFile } from "../shared/harness-read.ts";
import { passAnswerSchema, toStrictJsonSchema } from "../shared/output-schema.ts";
import { ANSWER_READ_ROUNDS, escapeText, tagEscaper } from "../shared/render-input.ts";

const Pick = z.object({
  path: z.string(),
  first_line: z.number().int().nullable(),
  last_line: z.number().int().nullable(),
});
export type Pick = z.infer<typeof Pick>;

const ReadVariant = z.object({ pass: z.literal("read"), read: z.array(Pick) });

/** An answer that asks for parts of the harness in place of answering the task. */
export const ReadRequest = z.object({ answer: ReadVariant });

const withRead = (schema: ReturnType<typeof passAnswerSchema>) =>
  z.object({ answer: z.discriminatedUnion("pass", [...schema.shape.answer.options, ReadVariant]) });

/**
 * The format every pass of a run with something to read sends: the passes' variants and one that
 * asks to read, so that they still share one schema.
 */
export const readingAnswerFormat = (
  tour: boolean | undefined,
  history = false,
  search = false,
) => ({
  type: "json_schema",
  schema: toStrictJsonSchema(withRead(passAnswerSchema(tour, history, search))),
});

const escapeRead = (
  (tags) => (text: string) =>
    tags(escapeText(text))
)(tagEscaper(["harness_reads", "harness_read"]));

const attribute = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export interface ServedPicks {
  readonly reads: readonly HarnessRead[];
  /** The parts as the pass is given them, or why it can't have each. */
  readonly block: string;
}

/**
 * Each pick of the `round`th ask, served from the harness as the read tool serves a read, with
 * the ref a point marks it by: given the path alone, a pass marked the guideline file that links it.
 */
export const servePicks = (
  picks: readonly Pick[],
  harness: InputHarness,
  round: number,
): ServedPicks => {
  const refs = new Map(harness.files.map(({ path, ref }) => [path, ref]));
  const served = picks.map((pick) => ({
    pick,
    served: readHarnessFile(harness.contents, pick.path, pick, round),
  }));
  const parts = served.map(({ pick, served }) => {
    const ref = refs.get(pick.path);
    const opening = `<harness_read path="${attribute(pick.path)}"${ref === undefined ? "" : ` ref="${ref}"`}`;
    if ("refused" in served) return `${opening} refused="${attribute(served.refused)}" />`;
    const { fromLine, toLine } = served.read;
    const lines = fromLine === null ? "" : ` lines="${fromLine}-${toLine}"`;
    return `${opening}${lines}>\n${escapeRead(served.text)}\n</harness_read>`;
  });
  return {
    reads: served.map(({ served }) => served.read),
    block: ["<harness_reads>", ...parts, "</harness_reads>"].join("\n"),
  };
};

/** What a pass is told with the parts of its `asked`th ask, in the thread that has its task. */
export const afterReads = (pass: ModelPass, asked: number): string => {
  const left = ANSWER_READ_ROUNDS - asked;
  return left <= 0
    ? `You asked for the parts in <harness_reads> above, and can't ask again: answer the task now, with pass "${pass}".`
    : `You asked for the parts in <harness_reads> above. Answer the task now. Ask again only for a part that what you read shows you still need; you can ask ${left} more time${left === 1 ? "" : "s"}.`;
};
