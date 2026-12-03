import { fenceFor } from "../../../../src/domain/review/index.ts";

/** A field's text and selection, as a textarea has them. */
export interface FieldState {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * One replacement of `text[from, to)` with `insert`, then the selection. Applied as one edit, so
 * the browser's undo takes it back in one step.
 */
export interface Edit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly start: number;
  readonly end: number;
}

export type Format =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "link"
  | "quote"
  | "bullets"
  | "numbers"
  | "tasks"
  | "heading";

const URL = /^https?:\/\/\S+$/;

const wrap = ({ text, start, end }: FieldState, marker: string): Edit => {
  const before = text.slice(start - marker.length, start);
  const after = text.slice(end, end + marker.length);
  if (before === marker && after === marker) {
    return {
      from: start - marker.length,
      to: end + marker.length,
      insert: text.slice(start, end),
      start: start - marker.length,
      end: end - marker.length,
    };
  }
  const selected = text.slice(start, end);
  return {
    from: start,
    to: end,
    insert: `${marker}${selected}${marker}`,
    start: start + marker.length,
    end: end + marker.length,
  };
};

/**
 * The start of the line `at` is on, and the end of the line `to` is on. A selection ending just
 * after a newline, as a triple click leaves it, ends on the line before.
 */
const lineBounds = (text: string, at: number, to: number) => {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const last = to > at && text[to - 1] === "\n" ? to - 1 : to;
  const next = text.indexOf("\n", last);
  return { from, to: next === -1 ? text.length : next };
};

/**
 * What goes before a block put at `at` so it's a block of its own on both hosts: a blank line after
 * text, which Bitbucket's Python-Markdown needs before a list, a quote or a fence, and GitHub takes.
 */
const gapBefore = (text: string, at: number): string => {
  const head = text.slice(0, at);
  if (head.trim() === "" || /\n[ \t]*\n$/.test(head)) return "";
  return head.endsWith("\n") ? "\n" : "\n\n";
};

/** What goes after a block ending at `at`, so the text after it isn't read as more of it. */
const gapAfter = (text: string, at: number): string => {
  const rest = text.slice(at);
  if (rest.trim() === "" || /^\n[ \t]*\n/.test(rest)) return "";
  return rest.startsWith("\n") ? "\n" : "\n\n";
};

/** The line before the one starting at `from`, or null on the first line. */
const lineBefore = (text: string, from: number): string | null =>
  from === 0 ? null : text.slice(text.lastIndexOf("\n", from - 2) + 1, from - 1);

/**
 * Prefixes the selected lines, or takes the prefix off when they all have it. A block, a list or a
 * quote, gets a blank line above it after text, unless the line above is already one of its kind.
 */
const prefixLines = (
  state: FieldState,
  prefix: (index: number) => string,
  has: RegExp,
  block: boolean,
): Edit => {
  const { from, to } = lineBounds(state.text, state.start, state.end);
  const lines = state.text.slice(from, to).split("\n");
  const allHave = lines.every((line) => has.test(line));
  const next = allHave
    ? lines.map((line) => line.replace(has, ""))
    : lines.map((line, index) => `${prefix(index)}${line}`);
  const above = lineBefore(state.text, from);
  const lead =
    !block || allHave || (above !== null && has.test(above)) ? "" : gapBefore(state.text, from);
  const insert = `${lead}${next.join("\n")}`;
  const single = lines.length === 1 && state.start === state.end;
  const caret = single ? state.start + insert.length - (to - from) : from + insert.length;
  return {
    from,
    to,
    insert,
    start: single ? caret : from + lead.length,
    end: caret,
  };
};

const code = (state: FieldState): Edit => {
  const selected = state.text.slice(state.start, state.end);
  if (!selected.includes("\n")) return wrap(state, "`");
  const fence = fenceFor(selected.split("\n"));
  const lead = gapBefore(state.text, state.start);
  const tail = gapAfter(state.text, state.end);
  const insert = `${lead}${fence}\n${selected}\n${fence}${tail}`;
  const start = state.start + lead.length + fence.length + 1;
  return { from: state.start, to: state.end, insert, start, end: start + selected.length };
};

const link = ({ text, start, end }: FieldState): Edit => {
  const selected = text.slice(start, end);
  if (URL.test(selected)) {
    return { from: start, to: end, insert: `[](${selected})`, start: start + 1, end: start + 1 };
  }
  const insert = `[${selected}](url)`;
  const at = start + selected.length + 3;
  return { from: start, to: end, insert, start: at, end: at + 3 };
};

/** The edit a toolbar button or its key makes on the field. */
export const formatEdit = (state: FieldState, format: Format): Edit => {
  switch (format) {
    case "bold":
      return wrap(state, "**");
    case "italic":
      return wrap(state, "_");
    case "strike":
      return wrap(state, "~~");
    case "code":
      return code(state);
    case "link":
      return link(state);
    case "quote":
      return prefixLines(state, () => "> ", /^> ?/, true);
    case "bullets":
      return prefixLines(state, () => "- ", /^- (?!\[[ xX]\] )/, true);
    case "numbers":
      return prefixLines(state, (index) => `${index + 1}. `, /^\d+\. /, true);
    case "tasks":
      return prefixLines(state, () => "- [ ] ", /^- \[[ xX]\] /, true);
    case "heading":
      return prefixLines(state, () => "### ", /^#{1,6} /, false);
  }
};

/**
 * A ```suggestion block of the lines the comment is on, on lines of its own after the caret's line,
 * with the caret at the end of its last line, where the reviewer starts changing them.
 */
export const suggestionEdit = (state: FieldState, lines: readonly string[]): Edit => {
  const { to } = lineBounds(state.text, state.end, state.end);
  const lead = gapBefore(state.text, to);
  const fence = fenceFor(lines);
  const body = lines.join("\n");
  const insert = `${lead}${fence}suggestion\n${body}\n${fence}`;
  const caret = to + lead.length + fence.length + "suggestion\n".length + body.length;
  return { from: to, to, insert, start: caret, end: caret };
};

const LIST_ITEM = /^(\s*)([-*+]|(\d+)([.)]))( \[[ xX]\])? /;

/**
 * Enter at the end of a list item starts the next one; on an item with nothing in it, it ends the
 * list. Null where Enter should do what it always does.
 */
export const enterEdit = ({ text, start, end }: FieldState): Edit | null => {
  if (start !== end) return null;
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", start);
  if ((lineEnd === -1 ? text.length : lineEnd) !== start) return null;
  const line = text.slice(from, start);
  const item = LIST_ITEM.exec(line);
  if (item === null) return null;
  if (line.length === item[0].length) {
    return { from, to: start, insert: "", start: from, end: from };
  }
  const [, indent = "", bullet = "-", number, delimiter = "."] = item;
  const marker = number === undefined ? bullet : `${Number(number) + 1}${delimiter}`;
  const insert = `\n${indent}${marker}${item[5] === undefined ? "" : " [ ]"} `;
  return {
    from: start,
    to: start,
    insert,
    start: start + insert.length,
    end: start + insert.length,
  };
};

/** A URL pasted over selected text links the text, as on GitHub. Null for any other paste. */
export const pasteEdit = ({ text, start, end }: FieldState, pasted: string): Edit | null => {
  const url = pasted.trim();
  const selected = text.slice(start, end);
  if (start === end || !URL.test(url) || URL.test(selected) || selected.includes("\n")) return null;
  const insert = `[${selected}](${url})`;
  return { from: start, to: end, insert, start: start + insert.length, end: start + insert.length };
};

/**
 * A table pasted from a spreadsheet or a page, as a Markdown table: its first row the header, every
 * row as wide as the widest, a cell's line breaks as spaces and its pipes escaped. A block of its
 * own, with the caret after it. Null for no rows.
 */
export const tableEdit = (
  { text, start, end }: FieldState,
  rows: readonly (readonly string[])[],
): Edit | null => {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const [head, ...body] = rows;
  if (head === undefined || width === 0) return null;
  const cell = (value: string) => value.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
  const row = (cells: readonly string[]) =>
    `| ${Array.from({ length: width }, (_, at) => cell(cells[at] ?? "")).join(" | ")} |`;
  const table = [row(head), `|${" --- |".repeat(width)}`, ...body.map(row)].join("\n");
  const lead = gapBefore(text, start);
  const insert = `${lead}${table}${gapAfter(text, end)}`;
  const caret = start + lead.length + table.length;
  return { from: start, to: end, insert, start: caret, end: caret };
};

/**
 * A reply with text from a comment quoted at its end, apart from what's written, and a blank line
 * after the quote to write under it.
 */
export const withQuote = (reply: string, selected: string): string => {
  const quote = selected
    .trim()
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
  const written = reply.trimEnd();
  return `${written === "" ? "" : `${written}\n\n`}${quote}\n\n`;
};
