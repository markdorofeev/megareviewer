import type { Node } from "prosemirror-model";
import { type Command, EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";
import {
  editingKeys,
  formatCommand,
  hasSuggestion,
  insertQuote,
  insertSuggestion,
  isActive,
  linkHref,
  markdownRules,
  setLink,
} from "./commands.ts";
import { bodyOf, openBody } from "./document.ts";
import { FORMATS, type Format } from "./formats.ts";

/** Where `text` is in the document, the first time, as positions around it. */
const find = (doc: Node, text: string): { from: number; to: number } => {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found !== null || !node.isText) return found === null;
    const at = (node.text ?? "").indexOf(text);
    if (at !== -1) found = { from: pos + at, to: pos + at + text.length };
    return false;
  });
  if (found === null) throw new Error(`No "${text}" in the document`);
  return found;
};

/** A body open in a state, with `selected` selected, or the caret after its text. */
const stateOf = (body: string, selected?: string, caret = false): EditorState => {
  const doc = openBody(body);
  const state = EditorState.create({ doc });
  if (selected === undefined) return state;
  const { from, to } = find(doc, selected);
  return state.apply(
    state.tr.setSelection(TextSelection.create(doc, caret ? to : from, caret ? undefined : to)),
  );
};

const run = (state: EditorState, command: Command): EditorState => {
  let next = state;
  const done = command(state, (tr) => {
    next = state.apply(tr);
  });
  expect(done).toBe(true);
  return next;
};

const format = (state: EditorState, which: Exclude<Format, "link">) =>
  run(state, formatCommand(which));

describe("the toolbar's commands", () => {
  it("puts each mark on the selection and takes it off again", () => {
    const marks = [
      ["bold", "**"],
      ["italic", "_"],
      ["strike", "~~"],
      ["code", "`"],
    ] as const;
    for (const [key, marker] of marks) {
      const on = format(stateOf("say this twice", "this"), key);
      expect(bodyOf(on.doc)).toBe(`say ${marker}this${marker} twice`);
      expect(isActive(on, key)).toBe(true);
      const off = format(on, key);
      expect(bodyOf(off.doc)).toBe("say this twice");
      expect(isActive(off, key)).toBe(false);
    }
  });

  it("makes selected lines a code block, and the block text again", () => {
    const state = stateOf("one\n\ntwo", "one");
    const both = state.apply(
      state.tr.setSelection(
        TextSelection.create(state.doc, find(state.doc, "one").from, find(state.doc, "two").to),
      ),
    );
    const code = format(both, "code");
    expect(bodyOf(code.doc)).toBe("```\none\ntwo\n```");
    expect(isActive(code, "code")).toBe(true);
    expect(bodyOf(format(code, "code").doc)).toBe("one\ntwo");
  });

  it("turns a heading and a quote on and off", () => {
    const heading = format(stateOf("Title", "Title", true), "heading");
    expect(bodyOf(heading.doc)).toBe("### Title");
    expect(isActive(heading, "heading")).toBe(true);
    expect(bodyOf(format(heading, "heading").doc)).toBe("Title");

    const quote = format(stateOf("Said", "Said", true), "quote");
    expect(bodyOf(quote.doc)).toBe("> Said");
    expect(isActive(quote, "quote")).toBe(true);
    expect(bodyOf(format(quote, "quote").doc)).toBe("Said");
  });

  it("puts lines in a list, changes its kind, and takes them out", () => {
    const bullets = format(stateOf("one", "one", true), "bullets");
    expect(bodyOf(bullets.doc)).toBe("- one");
    expect(isActive(bullets, "bullets")).toBe(true);
    const numbers = format(bullets, "numbers");
    expect(bodyOf(numbers.doc)).toBe("1. one");
    expect(isActive(numbers, "numbers")).toBe(true);
    expect(isActive(numbers, "bullets")).toBe(false);
    const tasks = format(numbers, "tasks");
    expect(bodyOf(tasks.doc)).toBe("- [ ] one");
    expect(isActive(tasks, "tasks")).toBe(true);
    expect(isActive(tasks, "bullets")).toBe(false);
    const out = format(tasks, "tasks");
    expect(bodyOf(out.doc)).toBe("one");
    expect(bodyOf(format(stateOf("one", "one", true), "tasks").doc)).toBe("- [ ] one");
  });

  it("links the selection, reads the link's URL, and takes it off", () => {
    const linked = run(stateOf("see this", "this"), setLink("https://example.com/"));
    expect(bodyOf(linked.doc)).toBe("see [this](https://example.com/)");
    expect(isActive(linked, "link")).toBe(true);
    const caret = linked.apply(
      linked.tr.setSelection(TextSelection.create(linked.doc, find(linked.doc, "this").from + 2)),
    );
    expect(linkHref(caret)).toBe("https://example.com/");
    expect(bodyOf(run(caret, setLink(null)).doc)).toBe("see this");
    expect(setLink("not a url")(linked)).toBe(false);
  });

  it("writes a URL as its own link with nothing selected", () => {
    const state = EditorState.create({ doc: openBody("") });
    expect(bodyOf(run(state, setLink("https://example.com/a")).doc)).toBe("https://example.com/a");
  });

  it("puts one suggestion after the caret's block, the caret at the end of its lines", () => {
    const state = stateOf("Guard the null.\n\nAfter.", "Guard", true);
    const suggested = run(state, insertSuggestion(["const a = 1;", "  b();"]));
    expect(bodyOf(suggested.doc)).toBe(
      "Guard the null.\n\n```suggestion\nconst a = 1;\n  b();\n```\n\nAfter.",
    );
    expect(hasSuggestion(suggested)).toBe(true);
    expect(
      suggested.selection.$from.parent.textContent.slice(0, suggested.selection.$from.parentOffset),
    ).toBe("const a = 1;\n  b();");
    expect(insertSuggestion(["x"])(suggested)).toBe(false);
    // In an empty field it takes the empty line's place.
    expect(bodyOf(run(EditorState.create({ doc: openBody("") }), insertSuggestion([])).doc)).toBe(
      "```suggestion\n```",
    );
  });

  it("quotes text from a thread in its own block with a line to write under it", () => {
    const state = EditorState.create({ doc: openBody("") });
    const quoted = run(state, insertQuote("First line\nsecond\n\nNext *paragraph*"));
    expect(bodyOf(quoted.doc)).toBe("> First line\n> second\n>\n> Next \\*paragraph\\*");
    expect(quoted.selection.$from.parent.type.name).toBe("paragraph");
    expect(quoted.selection.$from.depth).toBe(1);
    const after = run(stateOf("Written.", "Written.", true), insertQuote("said"));
    expect(bodyOf(after.doc)).toBe("Written.\n\n> said");
  });

  it("offers every format in the toolbar's order", () => {
    expect(FORMATS).toEqual([
      "heading",
      "bold",
      "italic",
      "strike",
      "quote",
      "code",
      "link",
      "bullets",
      "numbers",
      "tasks",
    ]);
  });
});

// Typed Markdown, through a view, as input rules hear typing.

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

const typed = (text: string, formats: readonly Format[] = FORMATS, body = ""): string => {
  const doc = openBody(body);
  view = new EditorView(document.createElement("div"), {
    state: EditorState.create({
      doc,
      plugins: [markdownRules(formats), ...editingKeys(formats)],
      selection: TextSelection.atEnd(doc),
    }),
  });
  const current = view;
  for (const char of text) {
    if (char === "\n") {
      current.someProp("handleKeyDown", (handle) =>
        handle(current, new KeyboardEvent("keydown", { key: "Enter" })),
      );
      continue;
    }
    const { from, to } = current.state.selection;
    const handled = current.someProp("handleTextInput", (handle) =>
      handle(current, from, to, char, () => current.state.tr.insertText(char, from, to)),
    );
    if (handled !== true) current.dispatch(current.state.tr.insertText(char, from, to));
  }
  return bodyOf(current.state.doc);
};

describe("typed Markdown", () => {
  it("becomes the marks it writes", () => {
    expect(typed("a **bold** b")).toBe("a **bold** b");
    expect(typed("an _italic_ word")).toBe("an _italic_ word");
    expect(typed("~~gone~~")).toBe("~~gone~~");
    expect(typed("call `x()`")).toBe("call `x()`");
    expect(typed("snake_case_name")).toBe("snake_case_name");
  });

  it("becomes the blocks it writes", () => {
    expect(typed("### Title")).toBe("### Title");
    expect(typed("> said")).toBe("> said");
    expect(typed("- one\ntwo")).toBe("- one\n- two");
    expect(typed("3. three\nfour")).toBe("3. three\n4. four");
    expect(typed("- [ ] task\nnext")).toBe("- [ ] task\n- [ ] next");
    expect(typed("- [x] done")).toBe("- [x] done");
    expect(typed("```ts code")).toBe("```ts\ncode\n```");
    expect(typed("```\nline")).toBe("```\nline\n```");
    expect(typed("---")).toBe("---");
  });

  it("ends a list on Enter in an empty item", () => {
    expect(typed("- one\n\nafter")).toBe("- one\n\nafter");
  });

  it("is only the formats the host renders", () => {
    expect(typed("**bold** and - x", ["italic"])).toBe("\\*\\*bold\\*\\* and - x");
    expect(typed("- [ ] task", ["tasks"])).toBe("- [ ] task");
    expect(typed("# no", ["bold"])).toBe("\\# no");
  });
});
