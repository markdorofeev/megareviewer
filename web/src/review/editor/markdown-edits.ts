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

const prefixLines = (state: FieldState, prefix: (index: number) => string, has: RegExp): Edit => {
  const { from, to } = lineBounds(state.text, state.start, state.end);
  const lines = state.text.slice(from, to).split("\n");
  const allHave = lines.every((line) => has.test(line));
  const next = allHave
    ? lines.map((line) => line.replace(has, ""))
    : lines.map((line, index) => `${prefix(index)}${line}`);
  const insert = next.join("\n");
  const single = lines.length === 1 && state.start === state.end;
  const caret = single ? state.start + insert.length - (to - from) : from + insert.length;
  return {
    from,
    to,
    insert,
    start: single ? caret : from,
    end: caret,
  };
};

const code = (state: FieldState): Edit => {
  const selected = state.text.slice(state.start, state.end);
  if (!selected.includes("\n")) return wrap(state, "`");
  const lines = selected.split("\n");
  const fence = fenceFor(lines);
  const lead = state.start === 0 || state.text[state.start - 1] === "\n" ? "" : "\n";
  const insert = `${lead}${fence}\n${selected}\n${fence}`;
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
      return prefixLines(state, () => "> ", /^> ?/);
    case "bullets":
      return prefixLines(state, () => "- ", /^- (?!\[[ xX]\] )/);
    case "numbers":
      return prefixLines(state, (index) => `${index + 1}. `, /^\d+\. /);
    case "tasks":
      return prefixLines(state, () => "- [ ] ", /^- \[[ xX]\] /);
    case "heading":
      return prefixLines(state, () => "### ", /^#{1,6} /);
  }
};

/**
 * A ```suggestion block of the lines the comment is on, on lines of its own after the caret's line,
 * with the caret at the end of its last line, where the reviewer starts changing them.
 */
export const suggestionEdit = (state: FieldState, lines: readonly string[]): Edit => {
  const { to } = lineBounds(state.text, state.end, state.end);
  const head = state.text.slice(0, to);
  const lead =
    head.trim() === "" ? "" : head.endsWith("\n\n") ? "" : head.endsWith("\n") ? "\n" : "\n\n";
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
