import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { pasteInField, pressInField, selectInField, typeInField } from "../../testing/editor.ts";
import { CommentField, type CommentFieldHandle, withQuote } from "./comment-field.tsx";
import type { Format } from "./formats.ts";
import type { SuggestTool } from "./host-comments.ts";

const Field = ({
  initial = "",
  formats,
  suggest,
  onSubmit,
  onCancel,
}: {
  readonly initial?: string;
  readonly formats?: readonly Format[];
  readonly suggest?: SuggestTool;
  readonly onSubmit?: () => void;
  readonly onCancel?: () => void;
}) => {
  const [value, setValue] = useState(initial);
  const field = useRef<CommentFieldHandle>(null);
  return (
    <>
      <CommentField
        ref={field}
        aria-label="Comment"
        placeholder="Leave a comment"
        value={value}
        formats={formats}
        suggest={suggest}
        onChange={setValue}
        onSubmitShortcut={onSubmit}
        onCancel={onCancel}
      />
      <output>{value}</output>
      <button type="button" onClick={() => setValue("")}>
        Clear
      </button>
      <button type="button" onClick={() => field.current?.quote("Said\nthis")}>
        Quote reply
      </button>
    </>
  );
};

const field = () => screen.findByRole("textbox", { name: "Comment" });
const body = () => screen.getByRole("status").textContent;
const tool = (name: string) => screen.getByRole("button", { name });

describe("CommentField", () => {
  it("is a text box with its label and placeholder, inside the toolbar's box", async () => {
    render(<Field />);
    const box = await field();
    expect(box.getAttribute("aria-multiline")).toBe("true");
    expect(box.getAttribute("aria-placeholder")).toBe("Leave a comment");
    expect(screen.getByRole("toolbar", { name: "Formatting" })).toBeTruthy();
  });

  it("writes typed Markdown as what it formats", async () => {
    render(<Field />);
    await typeInField(await field(), "a **bold** and _it_\n- one\ntwo");
    expect(body()).toBe("a **bold** and _it_\n\n- one\n- two");
  });

  it("formats the selection from a button, shows the button pressed, and keeps the focus", async () => {
    const user = userEvent.setup();
    render(<Field initial="say this twice" />);
    const box = await field();
    await selectInField(box, "this");
    expect(tool("Bold").getAttribute("aria-pressed")).toBe("false");
    await user.click(tool("Bold"));
    expect(body()).toBe("say **this** twice");
    expect(tool("Bold").getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(box);
    await user.click(tool("Bulleted list"));
    expect(body()).toBe("- say **this** twice");
    expect(tool("Bulleted list").getAttribute("aria-pressed")).toBe("true");
  });

  it("takes the keymap's keys for bold and italic, and ⌘↵ adds the comment", async () => {
    const onSubmit = vi.fn();
    render(<Field initial="a b" onSubmit={onSubmit} />);
    const box = await field();
    await selectInField(box, "a");
    await pressInField(box, { key: "b", ctrlKey: true });
    await selectInField(box, "b");
    await pressInField(box, { key: "i", ctrlKey: true });
    expect(body()).toBe("**a** _b_");
    await pressInField(box, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("asks for a link's URL on ⌘K and links the selection with it", async () => {
    const user = userEvent.setup();
    render(<Field initial="see this" />);
    const box = await field();
    await selectInField(box, "this");
    await pressInField(box, { key: "k", ctrlKey: true });
    const url = await screen.findByRole("textbox", { name: "URL" });
    await user.type(url, "https://example.com/a{Enter}");
    expect(body()).toBe("see [this](https://example.com/a)");
    expect(tool("Link").getAttribute("aria-pressed")).toBe("true");
  });

  it("offers only the formats the host renders, and their keys", async () => {
    render(<Field initial="a" formats={["italic", "link"]} />);
    const box = await field();
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    expect(tool("Italic")).toBeTruthy();
    await selectInField(box, "a");
    await pressInField(box, { key: "b", ctrlKey: true });
    expect(body()).toBe("a");
  });

  it("puts one suggestion in, as its diff, and is off with one there", async () => {
    const user = userEvent.setup();
    render(<Field initial="Rename it." suggest={{ lines: ["const a = 1;"] }} />);
    const box = await field();
    await selectInField(box, "Rename");
    await user.click(tool("Suggest change"));
    await typeInField(box, " // b");
    expect(body()).toBe("Rename it.\n\n```suggestion\nconst a = 1; // b\n```");
    expect(box.querySelector("[data-kind=del]")?.textContent).toContain("const a = 1;");
    expect(tool("Suggest change").getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("The comment has a suggestion already")).toBeTruthy();
  });

  it("says why Suggest change is off where the host would apply it to fewer lines", async () => {
    render(<Field suggest={{ lines: null, off: "Only the last line." }} />);
    await field();
    expect(tool("Suggest change").getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Only the last line.")).toBeTruthy();
  });

  it("says a suggestion of nothing deletes the lines", async () => {
    render(<Field initial={"```suggestion\n```"} suggest={{ lines: ["a", "b"] }} />);
    const box = await field();
    expect(box.querySelector("[data-slot=suggestion-block]")?.textContent).toContain(
      "Deletes the 2 lines.",
    );
  });

  it("links selected text with a pasted URL, and reads pasted Markdown and tables", async () => {
    render(<Field initial="see this" />);
    const box = await field();
    await selectInField(box, "this");
    await pasteInField(box, { "text/plain": "https://example.com/a" });
    expect(body()).toBe("see [this](https://example.com/a)");

    await selectInField(box, "see");
    await pasteInField(box, { "text/plain": "**read**" });
    expect(body()).toBe("**read** [this](https://example.com/a)");

    await selectInField(box, "read");
    await pasteInField(box, {
      "text/plain": "a\tb",
      "text/html": "<table><tr><td>a</td><td>b|c</td></tr><tr><td>1</td><td>2</td></tr></table>",
    });
    expect(body()).toContain("| a | b\\|c |\n| --- | --- |\n| 1 | 2 |");
  });

  it("keeps raw Markdown it can't hold as it was written", async () => {
    const draft = "Run [this](javascript:alert(1)).\n\nAnd **that**.";
    render(<Field initial={draft} />);
    const box = await field();
    expect(box.querySelector("[data-slot=editor-raw]")?.textContent).toBe(
      "Run [this](javascript:alert(1)).",
    );
    await selectInField(box, "that");
    await pressInField(box, { key: "i", ctrlKey: true });
    expect(body()).toBe("Run [this](javascript:alert(1)).\n\nAnd **_that_**.");
  });

  it("ticks a task's box on a click", async () => {
    render(<Field initial="- [ ] task" />);
    const box = await field();
    const tick = box.querySelector("[data-task-box]");
    if (tick === null) throw new Error("No box");
    fireEvent.mouseDown(tick);
    expect(body()).toBe("- [x] task");
  });

  it("cancels on Esc where asked to, and starts again on a value from outside", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<Field initial="draft" onCancel={onCancel} />);
    const box = await field();
    await pressInField(box, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(box.textContent).toBe("");
    expect(screen.getByText("Leave a comment")).toBeTruthy();
  });

  it("quotes text at the caret, with a line to write under it", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await field();
    await user.click(screen.getByRole("button", { name: "Quote reply" }));
    expect(body()).toBe("> Said\n> this");
  });

  it("puts the editor in only when a field opens", async () => {
    // The page's other modules don't import it: the field loads it with a dynamic import.
    const sources = import.meta.glob("../../**/*.{ts,tsx}", { query: "?raw", import: "default" });
    const importers: string[] = [];
    for (const [path, load] of Object.entries(sources)) {
      // The field's own modules are this folder's.
      if (path.startsWith("./") || /\.test\.tsx?$/.test(path)) {
        continue;
      }
      const source = String(await load());
      if (/from "prosemirror-|editor\/(comment-editor|commands|document|schema)/.test(source)) {
        importers.push(path);
      }
    }
    expect(importers).toEqual([]);
  });
});

describe("withQuote", () => {
  it("quotes text at the end of a body, keeping what was written", () => {
    expect(withQuote("Written.", "said\n\nmore")).toBe("Written.\n\n> said\n>\n> more");
    expect(withQuote("", "  ")).toBe("");
  });
});
