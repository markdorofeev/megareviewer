import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { CommentField } from "./comment-field.tsx";

// In a file of its own, so the editor's chunk hasn't loaded when the fields first show.

const Field = ({ name, initial }: { readonly name: string; readonly initial: string }) => {
  const [value, setValue] = useState(initial);
  return (
    <section aria-label={name}>
      <CommentField aria-label={name} value={value} onChange={setValue} />
      <output>{value}</output>
    </section>
  );
};

/** Types as the browser does into a plain-text field: the text changes, then an input event. */
const typeEarly = (field: HTMLElement, text: string) => {
  field.append(document.createTextNode(text));
  fireEvent.input(field);
};

describe("a comment field whose editor is still loading", () => {
  it("takes what's typed before the editor is there, and keeps it once it is", async () => {
    render(
      <>
        <Field name="New" initial="" />
        <Field name="Draft" initial="**Draft**" />
      </>,
    );
    // Before the editor's chunk is in, the field is there to type in, with what it holds.
    const fresh = screen.getByRole("textbox", { name: "New" });
    const draft = screen.getByRole("textbox", { name: "Draft" });
    expect(draft.textContent).toBe("**Draft**");
    typeEarly(fresh, "Typed _early_");
    typeEarly(draft, " and more");
    const body = (name: string) =>
      within(screen.getByRole("region", { name })).getByRole("status").textContent;
    // Saved as it's typed, so closing the box before the editor is in loses nothing.
    expect(body("New")).toBe("Typed _early_");

    // The chunk's first import is transformed here, which under the whole suite takes over a second.
    await screen.findAllByRole("toolbar", { name: "Formatting" }, { timeout: 10_000 });
    // The same element, now the editor, showing the text as it will read.
    expect(screen.getByRole("textbox", { name: "New" })).toBe(fresh);
    expect(fresh.querySelector("em")?.textContent).toBe("early");
    expect(body("New")).toBe("Typed _early_");
    expect(draft.querySelector("strong")?.textContent).toBe("Draft");
    expect(body("Draft")).toBe("**Draft** and more");
  });
});
