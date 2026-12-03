import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { Format } from "./markdown-edits.ts";
import { MarkdownField, type SuggestTool } from "./markdown-field.tsx";

const Field = ({
  initial = "",
  formats,
  suggest,
}: {
  readonly initial?: string;
  readonly formats?: readonly Format[];
  readonly suggest?: SuggestTool;
}) => {
  const [value, setValue] = useState(initial);
  return (
    <>
      <button type="button">Before</button>
      <MarkdownField
        aria-label="Comment"
        value={value}
        formats={formats}
        suggest={suggest}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="button">After</button>
    </>
  );
};

const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Comment" });

const select = (start: number, end: number) => {
  field().focus();
  field().setSelectionRange(start, end);
};

describe("MarkdownField", () => {
  it("formats the field's selection from a button and leaves the focus in the field", async () => {
    const user = userEvent.setup();
    render(<Field initial="say this twice" />);
    select(4, 8);
    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(field().value).toBe("say **this** twice");
    expect(document.activeElement).toBe(field());
    expect(field().value.slice(field().selectionStart, field().selectionEnd)).toBe("this");
    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(field().value).toBe("say this twice");
  });

  it("takes ⌘B, ⌘I and ⌘K in the field", async () => {
    const user = userEvent.setup();
    render(<Field initial="a b c" />);
    select(0, 1);
    await user.keyboard("{Control>}b{/Control}");
    select(6, 7);
    await user.keyboard("{Control>}i{/Control}");
    select(10, 11);
    await user.keyboard("{Control>}k{/Control}");
    expect(field().value).toBe("**a** _b_ [c](url)");
  });

  it("leaves ⌘B alone outside the field", () => {
    render(<Field initial="a" />);
    const outside = screen.getByRole("button", { name: "After" });
    outside.focus();
    const pressed = fireEvent.keyDown(outside, { key: "b", ctrlKey: true });
    expect(pressed).toBe(true);
    expect(field().value).toBe("a");
  });

  it("is one Tab stop for the toolbar, with arrow keys inside it", async () => {
    const user = userEvent.setup();
    render(<Field />);
    screen.getByRole("button", { name: "Before" }).focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Heading" }));
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Bold" }));
    await user.tab();
    expect(document.activeElement).toBe(field());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
  });

  it("offers only the formats the host renders", () => {
    render(<Field formats={["bold", "link"]} />);
    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    const names = [...toolbar.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(names).toEqual(["Bold", "Link"]);
  });

  it("puts the comment's lines in a suggestion, in the code font, with the caret at their end", async () => {
    const user = userEvent.setup();
    render(<Field initial="Rename it" suggest={{ lines: ["const a = 1;"] }} />);
    select(9, 9);
    expect(field().className).not.toMatch(/font-mono/);
    await user.click(screen.getByRole("button", { name: "Suggest change" }));
    expect(field().value).toBe("Rename it\n\n```suggestion\nconst a = 1;\n```");
    expect(field().selectionStart).toBe("Rename it\n\n```suggestion\nconst a = 1;".length);
    expect(document.activeElement).toBe(field());
    expect(field().className).toMatch(/font-mono/);
  });

  it("continues a list on Enter, and adds a plain line on ⇧Enter", async () => {
    const user = userEvent.setup();
    render(<Field initial="- one" />);
    select(5, 5);
    await user.keyboard("{Enter}");
    expect(field().value).toBe("- one\n- ");
    await user.keyboard("two{Shift>}{Enter}{/Shift}");
    expect(field().value).toBe("- one\n- two\n");
  });

  it("pastes a table as a Markdown table, and a URL over text as a link", () => {
    render(<Field initial="see docs" />);
    select(4, 8);
    fireEvent.paste(field(), {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? "https://x.dev" : "") },
    });
    expect(field().value).toBe("see [docs](https://x.dev)");
    select(field().value.length, field().value.length);
    const html = "<table><tr><td>a|b</td><td>c</td></tr></table>";
    fireEvent.paste(field(), {
      clipboardData: { getData: (type: string) => (type === "text/html" ? html : "a|b\tc") },
    });
    expect(field().value).toBe("see [docs](https://x.dev)\n\n| a\\|b | c |\n| --- | --- |");
  });

  it("does nothing from the toolbar while the field is disabled", async () => {
    const user = userEvent.setup();
    render(<MarkdownField aria-label="Comment" value="x" disabled onChange={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(field().value).toBe("x");
  });
});
