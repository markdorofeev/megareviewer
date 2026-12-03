import { describe, expect, it } from "vitest";
import {
  type Edit,
  enterEdit,
  type FieldState,
  formatEdit,
  pasteEdit,
  suggestionEdit,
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

  it("doesn't read a task as a bullet", () => {
    expect(format("«- [ ] one»", "bullets")).toBe("«- - [ ] one»");
  });

  it("keeps the caret where it was on its line", () => {
    expect(format("first\nsec|ond", "quote")).toBe("first\n> sec|ond");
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

  it("starts an open task after a task", () => {
    expect(enter("- [x] done|")).toBe("- [x] done\n- [ ] |");
  });

  it("ends the list on an empty item", () => {
    expect(enter("- one\n- |")).toBe("- one\n|");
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
});
