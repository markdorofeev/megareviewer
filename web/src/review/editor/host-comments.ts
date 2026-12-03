import type { Format } from "./markdown-edits.ts";
import type { SuggestTool } from "./markdown-field.tsx";

/** What a PR's host makes of a comment's Markdown and of its lines, which the comment box follows. */
export interface HostComments {
  /** The formats the host renders as themselves: the toolbar's buttons. */
  readonly formats: readonly Format[];
  /** Said beside a range's lines in the box, where the host doesn't anchor a range as one. */
  readonly rangeNote?: string;
  /** Why Suggest change is off on a range, where the host would apply it to fewer lines. */
  readonly rangeSuggestionOff?: string;
}

/** Suggest change on these lines, a range or not: none without them, and off where the host says. */
export const suggestTool = (
  host: HostComments | undefined,
  lines: readonly string[] | null,
  range: boolean,
): SuggestTool | undefined => {
  if (lines === null) return undefined;
  const off = range ? host?.rangeSuggestionOff : undefined;
  return off === undefined ? { lines } : { lines: null, off };
};
