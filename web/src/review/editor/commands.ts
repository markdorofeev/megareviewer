import { baseKeymap, chainCommands, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import type { MarkType, Node, NodeType, ResolvedPos } from "prosemirror-model";
import { liftListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  type Command,
  type EditorState,
  type Plugin,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { findWrapping, liftTarget } from "prosemirror-transform";
import type { Format } from "./formats.ts";
import { marks, nodes, schema } from "./schema.ts";

// What the toolbar's buttons, the keys and typed Markdown do to the document, and whether the
// selection has a format, for a button's pressed state. Pure functions of the editor's state.

const MARKS: Partial<Record<Format, MarkType>> = {
  bold: marks.strong,
  italic: marks.emphasis,
  strike: marks.strike,
  code: marks.code,
  link: marks.link,
};

const markActive = (state: EditorState, type: MarkType): boolean => {
  const { from, to, empty, $from } = state.selection;
  if (empty) return type.isInSet(state.storedMarks ?? $from.marks()) !== undefined;
  return state.doc.rangeHasMark(from, to, type);
};

/** The list item the selection starts in, and the list it's in, nearest first. */
const listAt = ($pos: ResolvedPos): { readonly item: Node; readonly list: Node } | null => {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type === nodes.list_item) return { item: node, list: $pos.node(depth - 1) };
  }
  return null;
};

type ListKind = "bullets" | "numbers" | "tasks";

const kindOf = (found: { readonly item: Node; readonly list: Node }): ListKind =>
  found.item.attrs.checked !== null
    ? "tasks"
    : found.list.type === nodes.ordered_list
      ? "numbers"
      : "bullets";

const inside = (state: EditorState, type: NodeType): boolean => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type === type) return true;
  }
  return false;
};

/** Whether the selection has the format, so its button shows pressed. */
export const isActive = (state: EditorState, format: Format): boolean => {
  const mark = MARKS[format];
  if (format === "code" && state.selection.$from.parent.type === nodes.code_block) return true;
  if (mark !== undefined) return markActive(state, mark);
  if (format === "heading") return state.selection.$from.parent.type === nodes.heading;
  if (format === "quote") return inside(state, nodes.blockquote);
  const found = listAt(state.selection.$from);
  return found !== null && kindOf(found) === format;
};

/** Selected paragraphs in one code block, their lines its lines; back to text inside one. */
const toggleCode: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if ($from.parent.type === nodes.code_block) {
    return setBlockType(nodes.paragraph)(state, dispatch);
  }
  if ($from.sameParent($to)) return toggleMark(marks.code)(state, dispatch);
  const range = $from.blockRange($to);
  if (range === null) return false;
  const blocks: Node[] = [];
  for (let at = range.startIndex; at < range.endIndex; at += 1) {
    const child = range.parent.child(at);
    if (!child.isTextblock) return false;
    blocks.push(child);
  }
  const text = blocks.map((block) => block.textContent).join("\n");
  if (dispatch) {
    const code = nodes.code_block.create(null, text === "" ? null : schema.text(text));
    const tr = state.tr.replaceWith(range.start, range.end, code);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, range.start + 1 + text.length)));
  }
  return true;
};

const toggleHeading: Command = (state, dispatch) =>
  state.selection.$from.parent.type === nodes.heading
    ? setBlockType(nodes.paragraph)(state, dispatch)
    : setBlockType(nodes.heading, { level: 3 })(state, dispatch);

const toggleQuote: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, (node) => node.type === nodes.blockquote);
  if (range === null) return wrapIn(nodes.blockquote)(state, dispatch);
  const target = liftTarget(range);
  if (target === null) return false;
  if (dispatch) dispatch(state.tr.lift(range, target).scrollIntoView());
  return true;
};

/** Every item from `from` to `to` in `tr`'s document a task or not. */
const setTasks = (tr: Transaction, from: number, to: number, task: boolean) => {
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type !== nodes.list_item) return true;
    const checked = task ? (node.attrs.checked ?? false) : null;
    if (checked !== node.attrs.checked) tr.setNodeMarkup(pos, null, { checked });
    return true;
  });
};

/** In a list of this kind, out of it; in another, the list becomes this kind; else into one. */
const toggleList =
  (kind: ListKind): Command =>
  (state, dispatch) => {
    const { $from, $to } = state.selection;
    const found = listAt($from);
    const type = kind === "numbers" ? nodes.ordered_list : nodes.bullet_list;
    if (found !== null && kindOf(found) === kind) {
      return liftListItem(nodes.list_item)(state, dispatch);
    }
    const range = $from.blockRange(
      $to,
      (node) => node.type === nodes.bullet_list || node.type === nodes.ordered_list,
    );
    if (found !== null && range !== null) {
      if (dispatch) {
        const at = range.start - 1;
        const tr = state.tr.setNodeMarkup(at, type, kind === "numbers" ? { start: 1 } : null);
        setTasks(tr, range.start, range.end, kind === "tasks");
        dispatch(tr);
      }
      return true;
    }
    return wrapInList(type)(
      state,
      dispatch &&
        ((tr) => {
          if (kind === "tasks")
            setTasks(tr, tr.mapping.map($from.pos), tr.mapping.map($to.pos), true);
          dispatch(tr);
        }),
    );
  };

/** What a toolbar button does, except Link's, which asks for a URL first. */
export const formatCommand = (format: Exclude<Format, "link">): Command => {
  switch (format) {
    case "bold":
      return toggleMark(marks.strong);
    case "italic":
      return toggleMark(marks.emphasis);
    case "strike":
      return toggleMark(marks.strike);
    case "code":
      return toggleCode;
    case "heading":
      return toggleHeading;
    case "quote":
      return toggleQuote;
    case "bullets":
    case "numbers":
    case "tasks":
      return toggleList(format);
  }
};

/** The extent of the link the caret is in, or null. */
const linkAround = (state: EditorState): { readonly from: number; readonly to: number } | null => {
  const { $from } = state.selection;
  const mark =
    marks.link.isInSet($from.marks()) ?? marks.link.isInSet($from.nodeAfter?.marks ?? []);
  if (mark === undefined) return null;
  const start = $from.start();
  let run: { from: number; to: number } | null = null;
  let found: { from: number; to: number } | null = null;
  $from.parent.forEach((child, offset) => {
    const at = start + offset;
    if (!mark.isInSet(child.marks)) {
      run = null;
      return;
    }
    run =
      run !== null && run.to === at
        ? { from: run.from, to: at + child.nodeSize }
        : { from: at, to: at + child.nodeSize };
    if (run.from <= $from.pos && $from.pos <= run.to) found = run;
  });
  return found;
};

/** The URL of the link at the selection, which the link's field opens with. */
export const linkHref = (state: EditorState): string | null => {
  const { from, to, empty } = state.selection;
  if (empty) {
    const around = linkAround(state);
    return around === null
      ? null
      : (marks.link.isInSet(state.doc.resolve(around.from + 1).marks())?.attrs.href ?? null);
  }
  let href: string | null = null;
  state.doc.nodesBetween(from, to, (node) => {
    href ??= marks.link.isInSet(node.marks)?.attrs.href ?? null;
  });
  return href;
};

export const URL_PATTERN = /^https?:\/\/\S+$/i;

/**
 * Links the selection, or the link the caret is in, to `href`; with nothing selected outside a
 * link, writes the URL as its own text. Null takes the link off.
 */
export const setLink =
  (href: string | null): Command =>
  (state, dispatch) => {
    const { from, to, empty } = state.selection;
    const range = empty ? linkAround(state) : { from, to };
    if (href === null) {
      if (range === null) return false;
      dispatch?.(state.tr.removeMark(range.from, range.to, marks.link));
      return true;
    }
    if (!URL_PATTERN.test(href)) return false;
    if (state.selection.$from.parent.type.spec.code === true) return false;
    if (dispatch) {
      const link = marks.link.create({ href });
      if (range === null) {
        const tr = state.tr.insert(from, schema.text(href, [link]));
        dispatch(tr.removeStoredMark(marks.link));
      } else {
        dispatch(
          state.tr.removeMark(range.from, range.to, marks.link).addMark(range.from, range.to, link),
        );
      }
    }
    return true;
  };

export const hasSuggestion = (state: EditorState): boolean => {
  let found = false;
  state.doc.forEach((node) => {
    if (node.type === nodes.suggestion) found = true;
  });
  return found;
};

/** Where a block goes at the top: after the one the caret is in, or at the end. */
const afterTopBlock = (state: EditorState): number => {
  const { $from } = state.selection;
  return $from.depth === 0 ? $from.pos : $from.after(1);
};

/**
 * Suggest change: a block of the lines the comment is on after the caret's block, with the caret
 * at the end of its last line, where the reviewer starts changing them. One per comment.
 */
export const insertSuggestion =
  (lines: readonly string[]): Command =>
  (state, dispatch) => {
    if (hasSuggestion(state)) return false;
    if (dispatch) {
      const text = lines.join("\n");
      const block = nodes.suggestion.create(null, text === "" ? null : schema.text(text));
      const { $from } = state.selection;
      const empty =
        $from.depth === 1 &&
        $from.parent.type === nodes.paragraph &&
        $from.parent.content.size === 0;
      const at = empty ? $from.before(1) : afterTopBlock(state);
      const tr = empty
        ? state.tr.replaceWith(at, $from.after(1), block)
        : state.tr.insert(at, block);
      dispatch(
        tr.setSelection(TextSelection.create(tr.doc, at + 1 + text.length)).scrollIntoView(),
      );
    }
    return true;
  };

/**
 * Text quoted from a thread, as a quote at the caret: above an empty line, which stays for writing
 * under it, or after the caret's block with an empty line after it.
 */
export const insertQuote =
  (text: string): Command =>
  (state, dispatch) => {
    const paragraphs = text
      .trim()
      .split(/\n[ \t]*\n/)
      .map((one) => one.trim())
      .filter((one) => one !== "")
      .map((one) => nodes.paragraph.create(null, schema.text(one)));
    if (paragraphs.length === 0) return false;
    if (dispatch) {
      const quote = nodes.blockquote.create(null, paragraphs);
      const { $from } = state.selection;
      const blank =
        $from.depth === 1 &&
        $from.parent.type === nodes.paragraph &&
        $from.parent.content.size === 0;
      // The empty line keeps its place on the page, where the browser's caret is, under the quote.
      if (blank) {
        dispatch(state.tr.insert($from.before(1), quote).scrollIntoView());
        return true;
      }
      const at = afterTopBlock(state);
      const tr = state.tr.insert(at, [quote, nodes.paragraph.create()]);
      dispatch(
        tr.setSelection(TextSelection.create(tr.doc, at + quote.nodeSize + 1)).scrollIntoView(),
      );
    }
    return true;
  };

// Markdown typed into the field becomes what it writes.

/** `**x**` and the like: the delimiters go and the text between them gets the mark. */
const markRule = (pattern: RegExp, type: MarkType, delimiter: number) =>
  new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1] ?? "";
    if (inner === "") return null;
    const tr = state.tr;
    // The last character typed isn't in the document yet; the rest of the closing run is.
    tr.delete(end - (delimiter - 1), end);
    tr.delete(start, start + delimiter);
    tr.addMark(start, start + inner.length, type.create());
    tr.removeStoredMark(type);
    return tr;
  });

const ruleLine = new InputRule(/^---$/, (state, _match, start, end) => {
  const $start = state.doc.resolve(start);
  if ($start.parent.type !== nodes.paragraph || $start.parent.content.size !== end - start) {
    return null;
  }
  const from = $start.before();
  const tr = state.tr.replaceWith(from, $start.after(), [
    nodes.horizontal_rule.create(),
    nodes.paragraph.create(),
  ]);
  return tr.setSelection(TextSelection.create(tr.doc, from + 2));
});

/** `[ ] ` at the start of a list item makes it a task. */
const taskBox = new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
  const $start = state.doc.resolve(start);
  const found = listAt($start);
  if (found === null || $start.index($start.depth - 1) !== 0 || $start.parentOffset !== 0) {
    return null;
  }
  const itemAt = $start.before($start.depth - 1);
  return state.tr
    .delete(start, end)
    .setNodeMarkup(itemAt, null, { checked: (match[1] ?? " ") !== " " });
});

/** `- [ ] ` on a line of its own makes it a task, where the host has tasks but no bullets. */
const taskItem = new InputRule(/^\s*[-*]\s\[([ xX])\]\s$/, (state, match, start, end) => {
  const tr = state.tr.delete(start, end);
  const range = tr.doc.resolve(start).blockRange();
  const wrapping = range === null ? null : findWrapping(range, nodes.bullet_list);
  if (range === null || wrapping === null) return null;
  tr.wrap(range, wrapping);
  return tr.setNodeMarkup(range.start + 1, null, { checked: (match[1] ?? " ") !== " " });
});

/** The input rules of the formats a host renders, and a rule, which needs no button. */
export const markdownRules = (formats: readonly Format[]): Plugin => {
  const on = new Set(formats);
  const rules: InputRule[] = [ruleLine];
  if (on.has("bold")) {
    rules.push(markRule(/(?<![*\\])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, marks.strong, 2));
  }
  if (on.has("italic")) {
    rules.push(markRule(/(?<![_\p{L}\p{N}\\])_([^_\s](?:[^_]*[^_\s])?)_$/u, marks.emphasis, 1));
  }
  if (on.has("strike")) {
    rules.push(markRule(/(?<![~\\])~~([^~\s](?:[^~]*[^~\s])?)~~$/, marks.strike, 2));
  }
  if (on.has("code")) {
    rules.push(markRule(/(?<![`\\])`([^`]+)`$/, marks.code, 1));
    rules.push(
      textblockTypeInputRule(/^```([^\s`]*)\s$/, nodes.code_block, (match) => ({
        language: match[1] === "" ? null : (match[1] ?? null),
      })),
    );
  }
  if (on.has("heading")) {
    rules.push(
      textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (match) => ({
        level: match[1]?.length ?? 3,
      })),
    );
  }
  if (on.has("quote")) rules.push(wrappingInputRule(/^\s*>\s$/, nodes.blockquote));
  if (on.has("tasks")) {
    rules.push(taskBox);
    if (!on.has("bullets")) rules.push(taskItem);
  }
  if (on.has("bullets")) rules.push(wrappingInputRule(/^\s*[-*]\s$/, nodes.bullet_list));
  if (on.has("numbers")) {
    rules.push(
      wrappingInputRule(
        /^(\d{1,9})\.\s$/,
        nodes.ordered_list,
        (match) => ({ start: Number(match[1]) }),
        (match, node) => node.childCount + Number(node.attrs.start) === Number(match[1]),
      ),
    );
  }
  return inputRules({ rules });
};

// Keys inside the field. Bold, italic and link are the page's keymap's, in the field's own handler.

const splitItem: Command = (state, dispatch) => {
  const found = listAt(state.selection.$from);
  const task = found !== null && found.item.attrs.checked !== null;
  return splitListItem(nodes.list_item, task ? { checked: false } : undefined)(state, dispatch);
};

/** ⇧Enter: a line break in a paragraph, which the body keeps. */
const lineBreak: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== nodes.paragraph) return false;
  dispatch?.(state.tr.insertText("\n").scrollIntoView());
  return true;
};

/** Enter on a line of ``` and a language starts a code block. */
const fenceLine: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const match = /^```([^\s`]*)$/.exec($from.parent.textContent);
  if (!empty || $from.parent.type !== nodes.paragraph || match === null) return false;
  if (dispatch) {
    const code = nodes.code_block.create({ language: match[1] === "" ? null : match[1] });
    const tr = state.tr.replaceWith($from.before(), $from.after(), code);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.before() + 1)));
  }
  return true;
};

/** The base keys without ⌘↵ and Esc, which add or cancel the comment instead. */
const base = Object.fromEntries(
  Object.entries(baseKeymap).filter(([key]) => key !== "Mod-Enter" && key !== "Escape"),
);

/** The field's history and keys: ⌘Z and ⇧⌘Z are the field's, as in a textarea. */
export const editingKeys = (formats: readonly Format[]): Plugin[] => [
  history(),
  keymap({
    "Mod-z": undo,
    "Shift-Mod-z": redo,
    "Mod-y": redo,
    Enter: formats.includes("code") ? chainCommands(fenceLine, splitItem) : splitItem,
    "Shift-Enter": lineBreak,
  }),
  keymap(base),
];

/** The selection at the end of the document, where a field opened with text is written on. */
export const endOf = (doc: Node): Selection => Selection.atEnd(doc);
