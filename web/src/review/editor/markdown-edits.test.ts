import { describe, expect, it } from "vitest";
import {
  type Edit,
  enterEdit,
  type FieldState,
  formatEdit,
  pasteEdit,
  suggestionEdit,
  tableEdit,
  withQuote,
} from "./markdown-edits.ts";

/** A field written with « and » around the selection, or `|` at the caret. */
const field = (marked: string): FieldState => {
  const caret = marked.indexOf("|");
  if (caret !== -1) return { text: marked.replace("|", ""), start: caret, end: caret };
  const start = marked.indexOf("«");
  const end = marked.indexOf("»") - 1;
  return { text: marked.replace("«", "").replace("»", ""), start, end };
};

/** The field after the edit, marked the same way. */
const after = (state: FieldState, edit: Edit | null): string => {
  if (edit === null) return "unchanged";
  const text = state.text.slice(0, edit.from) + edit.insert + state.text.slice(edit.to);
  if (edit.start === edit.end) return `${text.slice(0, edit.start)}|${text.slice(edit.start)}`;
  return `${text.slice(0, edit.start)}«${text.slice(edit.start, edit.end)}»${text.slice(edit.end)}`;
};

const format = (marked: string, kind: Parameters<typeof formatEdit>[1]) => {
  const state = field(marked);
  return after(state, formatEdit(state, kind));
};

describe("formatEdit", () => {
  it("wraps the selection and keeps it selected", () => {
    expect(format("say «this» twice", "bold")).toBe("say **«this»** twice");
    expect(format("say «this» twice", "italic")).toBe("say _«this»_ twice");
  });

  it("puts the caret between the markers with nothing selected", () => {
    expect(format("say |", "bold")).toBe("say **|**");
  });

  it("unwraps text that already has the markers", () => {
    expect(format("say **«this»** twice", "bold")).toBe("say «this» twice");
  });

  it("makes a code span of one line and a fence of several", () => {
    expect(format("call «retry()» here", "code")).toBe("call `«retry()»` here");
    expect(format("«a\nb»", "code")).toBe("```\n«a\nb»\n```");
  });

  it("fences code that holds a fence with a longer one", () => {
    expect(format("«```\nx»", "code")).toBe("````\n«```\nx»\n````");
  });

  it("links the selection and selects the URL to type over", () => {
    expect(format("see «the docs»", "link")).toBe("see [the docs](«url»)");
  });

  it("links a selected URL and puts the caret on the text", () => {
    expect(format("«https://x.dev»", "link")).toBe("[|](https://x.dev)");
  });

  it("prefixes every selected line and selects them", () => {
    expect(format("«one\ntwo»", "bullets")).toBe("«- one\n- two»");
    expect(format("«one\ntwo»", "numbers")).toBe("«1. one\n2. two»");
    expect(format("«one»", "tasks")).toBe("«- [ ] one»");
    expect(format("o«ne\ntw»o", "quote")).toBe("«> one\n> two»");
  });

  it("takes the prefix off lines that all have it", () => {
    expect(format("«- one\n- two»", "bullets")).toBe("«one\ntwo»");
    expect(format("«> one»", "quote")).toBe("«one»");
  });

  it("turns each format on and off again", () => {
    const formats = [
      ["bold", "**«x»**"],
      ["italic", "_«x»_"],
      ["strike", "~~«x»~~"],
      ["code", "`«x»`"],
    ] as const;
    for (const [kind, on] of formats) {
      expect(format("«x»", kind)).toBe(on);
      expect(format(on, kind)).toBe("«x»");
    }
    const lines = [
      ["heading", "«### x»"],
      ["quote", "«> x»"],
      ["bullets", "«- x»"],
      ["numbers", "«1. x»"],
      ["tasks", "«- [ ] x»"],
    ] as const;
    for (const [kind, on] of lines) {
      expect(format("«x»", kind)).toBe(on);
      expect(format(on, kind)).toBe("«x»");
    }
  });

  it("puts a blank line between text and a list or quote under it", () => {
    expect(format("Intro\n|item", "bullets")).toBe("Intro\n\n- |item");
    expect(format("Intro\n«a\nb»", "numbers")).toBe("Intro\n\n«1. a\n2. b»");
    expect(format("Intro\n|said", "quote")).toBe("Intro\n\n> |said");
    expect(format("Intro\n|todo", "tasks")).toBe("Intro\n\n- [ ] |todo");
  });

  it("adds no blank line where there is one, or under an item of the same list", () => {
    expect(format("Intro\n\n|item", "bullets")).toBe("Intro\n\n- |item");
    expect(format("- one\n|two", "bullets")).toBe("- one\n- |two");
    expect(format("> one\n|two", "quote")).toBe("> one\n> |two");
  });

  it("puts a heading straight under text, which both hosts read as a heading", () => {
    expect(format("Intro\n|Title", "heading")).toBe("Intro\n### |Title");
  });

  it("fences code apart from the text around it", () => {
    expect(format("Look:\n«a\nb»", "code")).toBe("Look:\n\n```\n«a\nb»\n```");
    expect(format("Look: «a\nb» then", "code")).toBe("Look: \n\n```\n«a\nb»\n```\n\n then");
  });

  it("doesn't read a task as a bullet", () => {
    expect(format("«- [ ] one»", "bullets")).toBe("«- - [ ] one»");
  });

  it("keeps the caret where it was on its line", () => {
    expect(format("first\n\nsec|ond", "quote")).toBe("first\n\n> sec|ond");
  });

  it("stops at the line before when the selection ends after a newline", () => {
    expect(format("«one\n»two", "quote")).toBe("«> one»\ntwo");
  });
});

describe("suggestionEdit", () => {
  const suggest = (marked: string, lines: readonly string[]) => {
    const state = field(marked);
    return after(state, suggestionEdit(state, lines));
  };

  it("fills the block with the lines and leaves the caret at their end", () => {
    expect(suggest("|", ["const a = 1;"])).toBe("```suggestion\nconst a = 1;|\n```");
  });

  it("goes after the caret's line, apart from the text", () => {
    expect(suggest("Rename| it", ["x"])).toBe("Rename it\n\n```suggestion\nx|\n```");
  });

  it("fences lines that hold a fence with a longer one", () => {
    expect(suggest("|", ["```ts"])).toBe("````suggestion\n```ts|\n````");
    expect(suggest("|", ["````", "x"])).toBe("`````suggestion\n````\nx|\n`````");
  });

  it("goes under a blank line already there without adding one", () => {
    expect(suggest("Rename it\n\n|", ["x"])).toBe("Rename it\n\n```suggestion\nx|\n```");
  });

  it("puts every line in, and an empty block for no lines, which deletes them", () => {
    expect(suggest("|", ["a", "", "b"])).toBe("```suggestion\na\n\nb|\n```");
    expect(suggest("|", [])).toBe("```suggestion\n|\n```");
  });
});

describe("enterEdit", () => {
  const enter = (marked: string) => {
    const state = field(marked);
    return after(state, enterEdit(state));
  };

  it("starts the next item", () => {
    expect(enter("- one|")).toBe("- one\n- |");
    expect(enter("  * one|")).toBe("  * one\n  * |");
  });

  it("counts on a numbered list", () => {
    expect(enter("1. one\n2. two|")).toBe("1. one\n2. two\n3. |");
  });

  it("keeps a numbered list's delimiter", () => {
    expect(enter("1) one|")).toBe("1) one\n2) |");
  });

  it("starts an open task after a task", () => {
    expect(enter("- [x] done|")).toBe("- [x] done\n- [ ] |");
    expect(enter("- [ ] todo|")).toBe("- [ ] todo\n- [ ] |");
  });

  it("ends the list on an empty item of each kind", () => {
    expect(enter("- one\n- |")).toBe("- one\n|");
    expect(enter("1. one\n2. |")).toBe("1. one\n|");
    expect(enter("- [ ] one\n- [ ] |")).toBe("- [ ] one\n|");
  });

  it("leaves Enter alone with text selected", () => {
    expect(enter("- «one»")).toBe("unchanged");
  });

  it("leaves Enter alone mid-line and outside lists", () => {
    expect(enter("- o|ne")).toBe("unchanged");
    expect(enter("plain|")).toBe("unchanged");
  });
});

describe("pasteEdit", () => {
  const paste = (marked: string, pasted: string) => {
    const state = field(marked);
    return after(state, pasteEdit(state, pasted));
  };

  it("links the selected text to a pasted URL", () => {
    expect(paste("see «docs»", "https://x.dev/a")).toBe("see [docs](https://x.dev/a)|");
  });

  it("leaves a plain paste alone", () => {
    expect(paste("see «docs»", "words")).toBe("unchanged");
    expect(paste("see |", "https://x.dev")).toBe("unchanged");
  });

  it("leaves a URL pasted over a URL or several lines alone", () => {
    expect(paste("«https://a.dev»", "https://b.dev")).toBe("unchanged");
    expect(paste("«a\nb»", "https://b.dev")).toBe("unchanged");
  });
});

describe("tableEdit", () => {
  const table = (marked: string, rows: readonly (readonly string[])[]) => {
    const state = field(marked);
    return after(state, tableEdit(state, rows));
  };

  it("writes the first row as the header, with the caret after the table", () => {
    expect(
      table("|", [
        ["Name", "Count"],
        ["a", "1"],
      ]),
    ).toBe("| Name | Count |\n| --- | --- |\n| a | 1 ||");
  });

  it("escapes pipes, turns line breaks into spaces and fills short rows", () => {
    expect(table("|", [["a|b", "c"], ["two\nlines"]])).toBe(
      "| a\\|b | c |\n| --- | --- |\n| two lines |  ||",
    );
  });

  it("is a block of its own among text", () => {
    expect(table("See «x» then", [["h"]])).toBe("See \n\n| h |\n| --- ||\n\n then");
  });

  it("makes nothing of no rows", () => {
    expect(table("|", [])).toBe("unchanged");
    expect(table("|", [[]])).toBe("unchanged");
  });
});

describe("withQuote", () => {
  it("quotes each line of the selection, with a blank line after to write under", () => {
    expect(withQuote("", "one\n\n  two\n")).toBe("> one\n>\n>   two\n\n");
  });

  it("goes after what the reply says already, apart from it", () => {
    expect(withQuote("Agreed.\n", "x")).toBe("Agreed.\n\n> x\n\n");
  });
});
