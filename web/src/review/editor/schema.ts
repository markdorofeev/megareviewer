import { type DOMOutputSpec, type Node, Schema } from "prosemirror-model";
import type { Span, TableAlign } from "../../../../src/domain/review/index.ts";

// The editor's document is a comment body's blocks and spans, and nothing more: a node or a mark
// for each kind the parser reads, plus raw Markdown it can't hold. What the classes draw follows
// the thread view, so a comment looks the same written and posted.

/** A heading's weight by its level, as the thread view has it. */
const HEADING: Record<number, string> = {
  1: "text-heading font-semibold",
  2: "text-heading font-semibold",
  3: "text-body font-semibold",
};

const ALIGN: Record<Exclude<TableAlign, null>, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const CODE = "rounded-sm bg-muted px-1 font-code text-code-compact";
const BLOCK_CODE =
  "overflow-x-auto rounded-md border bg-surface-subtle px-2.5 py-1.5 font-code text-code-compact whitespace-pre";

/** A cell's spans drawn as the thread view draws them, for a table that's shown, not edited. */
const spanDOM = (span: Span): DOMOutputSpec | string => {
  switch (span.kind) {
    case "text":
      return span.text;
    case "code":
      return ["code", { class: CODE }, span.text];
    case "strong":
      return ["strong", { class: "font-semibold" }, ...spansDOM(span.spans)];
    case "emphasis":
      return ["em", ...spansDOM(span.spans)];
    case "strike":
      return ["del", ...spansDOM(span.spans)];
    case "link":
      return ["span", { class: "underline" }, ...spansDOM(span.spans)];
    case "image":
    case "video":
      return span.text;
  }
};

const spansDOM = (spans: readonly Span[]): (DOMOutputSpec | string)[] => spans.map(spanDOM);

const tableDOM = (node: Node): DOMOutputSpec => {
  const align: readonly TableAlign[] = node.attrs.align;
  const head: readonly (readonly Span[])[] = node.attrs.head;
  const rows: readonly (readonly (readonly Span[])[])[] = node.attrs.rows;
  const cell = (tag: "th" | "td", spans: readonly Span[], at: number): DOMOutputSpec => [
    tag,
    {
      class: `border px-2 py-1 ${tag === "th" ? "bg-muted font-semibold " : ""}${ALIGN[align[at] ?? "left"]}`,
    },
    ...spansDOM(spans),
  ];
  return [
    "div",
    { class: "overflow-x-auto", "data-slot": "editor-table" },
    [
      "table",
      { class: "border-collapse text-ui" },
      ["thead", ["tr", ...head.map((spans, at) => cell("th", spans, at))]],
      ["tbody", ...rows.map((row) => ["tr", ...row.map((spans, at) => cell("td", spans, at))])],
    ],
  ];
};

const mediaDOM = (node: Node): DOMOutputSpec => {
  const what = node.type.name === "video" ? "Video" : "Image";
  const alt: string = node.attrs.alt;
  return [
    "span",
    {
      "data-slot": "editor-media",
      class:
        "inline-flex items-center gap-1 rounded-sm border bg-muted px-1 text-caption text-muted-foreground",
    },
    alt === "" ? what : `${what}: ${alt}`,
  ];
};

export const schema = new Schema({
  nodes: {
    // A suggestion is read only at the top, as the parser reads one, and raw Markdown is a block
    // the parser read at the top.
    doc: { content: "(block | suggestion | raw)+" },
    // Its line breaks are the comment's own, as the parser keeps them.
    paragraph: {
      group: "block",
      content: "inline*",
      whitespace: "pre",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", { class: "whitespace-pre-wrap" }, 0],
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 3 } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [
        "p",
        { "data-slot": "thread-heading", class: HEADING[node.attrs.level] ?? "font-semibold" },
        0,
      ],
    },
    blockquote: {
      group: "block",
      content: "block+",
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => [
        "blockquote",
        { class: "flex flex-col gap-2 border-l-2 border-border pl-3 text-muted-foreground" },
        0,
      ],
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", { class: "flex list-disc flex-col gap-1 pl-5" }, 0],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: { start: { default: 1 } },
      parseDOM: [
        {
          tag: "ol",
          getAttrs: (dom) => ({ start: Number(dom.getAttribute("start") ?? 1) || 1 }),
        },
      ],
      toDOM: (node) => [
        "ol",
        { start: String(node.attrs.start), class: "flex list-decimal flex-col gap-1 pl-5" },
        0,
      ],
    },
    list_item: {
      content: "paragraph block*",
      // A task's box: true ticked, false not, null for an item that isn't a task.
      attrs: { checked: { default: null } },
      defining: true,
      parseDOM: [{ tag: "li" }],
      toDOM: (node) =>
        node.attrs.checked === null
          ? ["li", { class: "pl-1" }, ["div", { class: "flex min-w-0 flex-col gap-1" }, 0]]
          : [
              "li",
              { class: "-ml-5 flex list-none items-baseline gap-1.5", "data-task": "" },
              [
                "span",
                {
                  contenteditable: "false",
                  "aria-hidden": "true",
                  "data-task-box": "",
                  class: "w-4 shrink-0 cursor-pointer text-center select-none",
                },
                node.attrs.checked ? "☑" : "☐",
              ],
              ["div", { class: "flex min-w-0 flex-1 flex-col gap-1" }, 0],
            ],
    },
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      attrs: { language: { default: null } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: (node) => [
        "pre",
        {
          "data-slot": "thread-code",
          "data-language": node.attrs.language ?? "",
          class: BLOCK_CODE,
        },
        ["code", 0],
      ],
    },
    horizontal_rule: {
      group: "block",
      parseDOM: [{ tag: "hr" }],
      toDOM: () => ["hr", { class: "my-1 border-border" }],
    },
    /** A table is shown, and deleted or replaced whole: its cells aren't edited. */
    table: {
      group: "block",
      atom: true,
      selectable: true,
      attrs: { align: {}, head: {}, rows: {} },
      toDOM: tableDOM,
    },
    /** The lines that replace the ones the comment covers; drawn by its node view. */
    suggestion: {
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      isolating: true,
      toDOM: () => ["pre", { class: BLOCK_CODE }, 0],
    },
    /** Markdown the parser can't hold, shown and edited as it is and written back byte for byte. */
    raw: {
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      toDOM: () => ["pre", { "data-slot": "editor-raw", class: BLOCK_CODE }, 0],
    },
    text: { group: "inline" },
    image: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { alt: { default: "" }, url: { default: null }, size: { default: null } },
      toDOM: mediaDOM,
    },
    video: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { alt: { default: "" }, url: { default: null } },
      toDOM: mediaDOM,
    },
  },
  marks: {
    // Outermost first: a span nests in this order when the document is read into spans.
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs: (dom) => {
            const href = dom.getAttribute("href") ?? "";
            return /^https?:\/\//i.test(href) ? { href } : false;
          },
        },
      ],
      toDOM: (mark) => [
        "a",
        { href: mark.attrs.href, title: mark.attrs.href, class: "underline" },
        0,
      ],
    },
    strong: {
      parseDOM: [
        { tag: "strong" },
        { tag: "b", getAttrs: (dom) => dom.style.fontWeight !== "normal" && null },
        { style: "font-weight=bold" },
        {
          style: "font-weight",
          getAttrs: (value) => /^(bold(er)?|[6-9]\d\d)$/.test(value) && null,
        },
      ],
      toDOM: () => ["strong", { class: "font-semibold" }, 0],
    },
    emphasis: {
      parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
    strike: {
      parseDOM: [
        { tag: "s" },
        { tag: "del" },
        { tag: "strike" },
        { style: "text-decoration=line-through" },
      ],
      toDOM: () => ["del", 0],
    },
    code: {
      parseDOM: [{ tag: "code" }],
      toDOM: () => ["code", { class: CODE }, 0],
    },
  },
});

export const nodes = schema.nodes;
export const marks = schema.marks;
