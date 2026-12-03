import { Fragment, type Mark, type Node } from "prosemirror-model";
import {
  type BodyBlock,
  type ListItem,
  readBody,
  type Span,
  type TableAlign,
  type WrittenBlock,
  writeBody,
} from "../../../../src/domain/review/index.ts";
import { marks, nodes, schema } from "./schema.ts";

// A body's blocks to the editor's document and back. A body is read the way the page reads a
// thread, so a block reads the same in the field as on the host once it's posted.

const spanNodes = (span: Span, outer: readonly Mark[]): Node[] => {
  switch (span.kind) {
    case "text":
      return span.text === "" ? [] : [schema.text(span.text, outer)];
    case "code":
      return span.text === "" ? [] : [schema.text(span.text, marks.code.create().addToSet(outer))];
    case "strong":
      return inline(span.spans, marks.strong.create().addToSet(outer));
    case "emphasis":
      return inline(span.spans, marks.emphasis.create().addToSet(outer));
    case "strike":
      return inline(span.spans, marks.strike.create().addToSet(outer));
    case "link":
      return span.url === null
        ? inline(span.spans, outer)
        : inline(span.spans, marks.link.create({ href: span.url }).addToSet(outer));
    case "image":
      return [
        nodes.image.create({ alt: span.text, url: span.url, size: span.size ?? null }, null, outer),
      ];
    case "video":
      return [nodes.video.create({ alt: span.text, url: span.url }, null, outer)];
  }
};

const inline = (spans: readonly Span[], outer: readonly Mark[] = []): Node[] =>
  spans.flatMap((span) => spanNodes(span, outer));

const textblockOf = (lines: string) => (lines === "" ? null : schema.text(lines));

const item = (one: ListItem): Node => {
  const content = one.blocks.map(blockNode);
  const [first] = content;
  // An item starts with a paragraph, an empty one when its first block is something else.
  const body = first?.type === nodes.paragraph ? content : [nodes.paragraph.create(), ...content];
  return nodes.list_item.create({ checked: one.checked }, body);
};

const blockNode = (block: WrittenBlock): Node => {
  switch (block.kind) {
    case "raw":
      return nodes.raw.create(null, textblockOf(block.source));
    case "paragraph":
      return nodes.paragraph.create(null, inline(block.spans));
    case "heading":
      return nodes.heading.create({ level: block.level }, inline(block.spans));
    case "code":
      return nodes.code_block.create({ language: block.language }, textblockOf(block.text));
    case "suggestion":
      return nodes.suggestion.create(null, textblockOf(block.lines.join("\n")));
    case "quote":
      return nodes.blockquote.create(
        null,
        block.blocks.length === 0 ? nodes.paragraph.create() : block.blocks.map(blockNode),
      );
    case "list":
      return (block.ordered ? nodes.ordered_list : nodes.bullet_list).create(
        block.ordered ? { start: block.start } : null,
        block.items.map(item),
      );
    case "table":
      return nodes.table.create({ align: block.align, head: block.head, rows: block.rows });
    case "rule":
      return nodes.horizontal_rule.create();
  }
};

// The document read back into spans: marks nest link, bold, italic, strikethrough, code, from the
// outside in, and runs of the same marks are one span.

const RANK = ["link", "strong", "emphasis", "strike"] as const;
type Rank = (typeof RANK)[number];

interface Open {
  readonly mark: Mark;
  readonly spans: Span[];
}

const leafOf = (node: Node): Span | null => {
  if (node.isText) {
    const text = node.text ?? "";
    return node.marks.some((mark) => mark.type === marks.code)
      ? { kind: "code", text }
      : { kind: "text", text };
  }
  const alt: string = node.attrs.alt ?? "";
  const url: string | null = node.attrs.url ?? null;
  if (node.type === nodes.video) return { kind: "video", text: alt, url };
  const size: { width: number; height: number } | null = node.attrs.size ?? null;
  return size === null
    ? { kind: "image", text: alt, url }
    : { kind: "image", text: alt, url, size };
};

const closed = (open: Open): Span => {
  const name: string = open.mark.type.name;
  if (name === "link") return { kind: "link", url: open.mark.attrs.href, spans: open.spans };
  if (name === "strong" || name === "emphasis" || name === "strike") {
    return { kind: name, spans: open.spans };
  }
  return { kind: "text", text: "" };
};

export const spansOf = (parent: Node): Span[] => {
  const root: Span[] = [];
  const stack: Open[] = [];
  const into = () => stack.at(-1)?.spans ?? root;
  parent.forEach((child) => {
    const wanted = RANK.flatMap((name: Rank) =>
      child.marks.filter((mark) => mark.type.name === name),
    );
    let keep = 0;
    while (
      keep < stack.length &&
      keep < wanted.length &&
      stack[keep]?.mark.eq(wanted[keep] as Mark)
    ) {
      keep += 1;
    }
    while (stack.length > keep) {
      const open = stack.pop();
      if (open !== undefined) into().push(closed(open));
    }
    for (const mark of wanted.slice(keep)) stack.push({ mark, spans: [] });
    const leaf = leafOf(child);
    if (leaf !== null) into().push(leaf);
  });
  while (stack.length > 0) {
    const open = stack.pop();
    if (open !== undefined) into().push(closed(open));
  }
  return root;
};

const childBlocks = (parent: Node): WrittenBlock[] => {
  const blocks: WrittenBlock[] = [];
  parent.forEach((child) => {
    const block = nodeBlock(child);
    if (block !== null) blocks.push(block);
  });
  return blocks;
};

/** Blocks inside a quote or an item, where the schema has no raw block. */
const nestedBlocks = (parent: Node): BodyBlock[] =>
  childBlocks(parent).flatMap((block) => (block.kind === "raw" ? [] : [block]));

const nodeBlock = (node: Node): WrittenBlock | null => {
  switch (node.type) {
    case nodes.paragraph: {
      const spans = spansOf(node);
      return spans.length === 0 ? null : { kind: "paragraph", spans };
    }
    case nodes.heading:
      return { kind: "heading", level: node.attrs.level, spans: spansOf(node) };
    case nodes.code_block:
      return { kind: "code", language: node.attrs.language, text: node.textContent };
    case nodes.suggestion:
      return {
        kind: "suggestion",
        lines: node.textContent === "" ? [] : node.textContent.split("\n"),
      };
    case nodes.raw:
      return node.textContent.trim() === "" ? null : { kind: "raw", source: node.textContent };
    case nodes.blockquote:
      return { kind: "quote", blocks: nestedBlocks(node) };
    case nodes.bullet_list:
    case nodes.ordered_list: {
      const items: ListItem[] = [];
      node.forEach((child) => {
        items.push({ checked: child.attrs.checked, blocks: nestedBlocks(child) });
      });
      const ordered = node.type === nodes.ordered_list;
      return { kind: "list", ordered, start: ordered ? node.attrs.start : 1, items };
    }
    case nodes.table: {
      const align: readonly TableAlign[] = node.attrs.align;
      return { kind: "table", align, head: node.attrs.head, rows: node.attrs.rows };
    }
    case nodes.horizontal_rule:
      return { kind: "rule" };
    default:
      return null;
  }
};

/** The document's blocks, as `writeBody` writes them. */
export const blocksOf = (doc: Node): WrittenBlock[] => childBlocks(doc);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Blocks as the editor's document. A block the document can't hold as it is, such as a suggestion
 * of one empty line, is raw, its Markdown shown as it is: nothing changes by opening it.
 */
export const docOf = (blocks: readonly WrittenBlock[]): Node => {
  const content = blocks.map((block) => {
    const node = blockNode(block);
    if (block.kind === "raw") return node;
    return same(writeBody(blocksOf(nodes.doc.create(null, node))), writeBody([block]))
      ? node
      : nodes.raw.create(null, textblockOf(writeBody([block])));
  });
  return nodes.doc.create(null, content.length === 0 ? nodes.paragraph.create() : content);
};

/** A body opened in the field: as blocks where they're written back as they are, raw where not. */
export const openBody = (body: string): Node => docOf(readBody(body, "opened"));

/** The body the document writes. */
export const bodyOf = (doc: Node): string => writeBody(blocksOf(doc));

/** Blocks for a fragment pasted or inserted into the document. */
export const fragmentOf = (blocks: readonly WrittenBlock[]): Fragment =>
  Fragment.fromArray(docOf(blocks).content.content);
