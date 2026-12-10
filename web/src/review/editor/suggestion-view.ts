import type { Node } from "prosemirror-model";
import type { NodeView, ViewMutationRecord } from "prosemirror-view";

// Suggest change as the diff it will be: the lines the comment covers, removed, read only, and the
// new lines under them, edited as text in the code font with their spaces kept.

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  attributes: Readonly<Record<string, string>> = {},
): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value);
  return made;
};

const GUTTER = "sticky left-0 z-[1] w-5 shrink-0 select-none text-center";
const READ_ONLY = { contenteditable: "false" } as const;

const lineCount = (node: Node) => node.textContent.split("\n").length;

const deletes = (removed: readonly string[] | null) =>
  `Deletes ${removed === null ? "the lines" : removed.length === 1 ? "the line" : `the ${removed.length} lines`}.`;

export class SuggestionView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly gutter: HTMLElement;
  private readonly note: HTMLElement;
  private lines = 0;

  /** `removed` is the lines the comment covers, or null where the page doesn't have them. */
  constructor(node: Node, removed: readonly string[] | null) {
    this.dom = element("div", "min-w-0 rounded-md border font-code text-code-compact", {
      "data-slot": "suggestion-block",
    });
    const title = element(
      "p",
      "border-b px-2 py-1 font-sans text-caption font-medium text-muted-foreground",
      { ...READ_ONLY, "data-slot": "suggestion-title" },
    );
    title.textContent = "Suggested change";
    // Only the code scrolls sideways, as the diff's does: the header stays above it, and the − and
    // + stay at its edge, with the caret kept clear of them. The browser moves the caret for Home
    // and the arrows, and keeps it this padding from the edge: the gutter's 20 px and the line's
    // own 8, so a caret at a line's start scrolls the code all the way back.
    const code = element("div", "overflow-x-auto scroll-pl-7", { "data-slot": "suggestion-code" });
    const rows = element("div", "w-max min-w-full");
    code.append(rows);
    for (const line of removed ?? []) {
      const row = element("div", "flex min-h-5 whitespace-pre bg-diff-del-bg", {
        ...READ_ONLY,
        "data-kind": "del",
      });
      const mark = element("span", `${GUTTER} bg-diff-del-gutter text-diff-del-fg`, {
        "aria-hidden": "true",
        "data-slot": "suggestion-gutter",
      });
      mark.textContent = "−";
      const spoken = element("span", "sr-only");
      spoken.textContent = "removed line ";
      const text = element("span", "px-2");
      text.textContent = line;
      row.append(mark, spoken, text);
      rows.append(row);
    }
    const added = element("div", "flex bg-diff-add-bg", { "data-kind": "add" });
    this.gutter = element("div", `${GUTTER} whitespace-pre bg-diff-add-gutter text-diff-add-fg`, {
      ...READ_ONLY,
      "aria-hidden": "true",
      "data-slot": "suggestion-gutter",
    });
    this.contentDOM = element("pre", "min-h-5 flex-1 px-2 font-code whitespace-pre", {
      "data-slot": "suggestion-lines",
    });
    added.append(this.gutter, this.contentDOM);
    rows.append(added);
    this.note = element("p", "px-2 py-1 font-sans text-caption text-muted-foreground", READ_ONLY);
    this.note.textContent = deletes(removed);
    this.dom.append(title, code, this.note);
    this.update(node);
  }

  update(node: Node): boolean {
    if (node.type.name !== "suggestion") return false;
    const lines = lineCount(node);
    if (lines !== this.lines) {
      this.lines = lines;
      this.gutter.textContent = Array.from({ length: lines }, () => "+").join("\n");
    }
    this.note.hidden = node.textContent !== "";
    return true;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
  }
}
