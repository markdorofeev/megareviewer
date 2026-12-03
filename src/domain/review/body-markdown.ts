import {
  type BodyBlock,
  bareUrlAt,
  bareUrlSpan,
  type ListItem,
  linkUrl,
  parseBlocks,
  parseSourced,
  type Span,
  type TableAlign,
} from "./thread-body.ts";

// Writes a body's blocks back as Markdown both hosts render, so that reading it gives the same
// blocks. Every block is apart from the next by a blank line, which Bitbucket's renderer needs
// before a list, a quote, a fence or a table after text. A backslash goes only where a character
// would otherwise start something: each run of spans is written plainly first and read back, and
// only when that reads differently is every character that could start something escaped.

/** Markdown the parser can't hold as blocks, kept as it was written and written back as is. */
export interface RawBlock {
  readonly kind: "raw";
  readonly source: string;
}

export type WrittenBlock = BodyBlock | RawBlock;

const PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const WORD = /^[\p{L}\p{N}]$/u;
const isWord = (char: string | undefined) => char !== undefined && WORD.test(char);
/** `&` that would start an entity, which hosts read whether or not the parser knows it. */
const ENTITY = /^&(?:#\d|#[xX][0-9a-fA-F]|[A-Za-z][A-Za-z0-9]*;)/;
const AUTOLINK = /^https?:\/\/[^\s<>]*$/i;
const DELIMITER_CELL = /^:?-+:?$/;

/** Plain or structured values equal, keys with `undefined` taken as absent. */
const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = new Map(Object.entries(b).filter(([, value]) => value !== undefined));
  return (
    left.length === right.size &&
    left.every(([key, value]) => right.has(key) && same(value, right.get(key)))
  );
};

// Spans as the parser gives them back: adjacent text joined, marks without the whitespace at their
// ends (a mark can't open before a space or close after one), no line break in a code span or an
// alt text, and a bare URL in text as the link both hosts make of it.

/** The quote an `<img>` tag's alt text goes in, or null when the tag can't hold it or the URL. */
const quoteFor = (alt: string, url: string | null): string | null => {
  if (url === null || /[<>"]/.test(url) || /[<>]/.test(alt)) return null;
  if (!alt.includes('"')) return '"';
  return alt.includes("'") ? null : "'";
};

/** Where spans are: a paragraph's run lines, a heading's and a cell's are one line. */
type Place = "paragraph" | "heading" | "cell";

type Marked = Extract<Span, { kind: "strong" | "emphasis" | "strike" }>;
const isMarked = (span: Span | undefined): span is Marked =>
  span?.kind === "strong" || span?.kind === "emphasis" || span?.kind === "strike";

/** A text run's bare URLs as the parser links them, given what's around the run. */
const linkify = (
  text: string,
  cell: boolean,
  around: { readonly urlAfter: boolean; readonly lineStart: boolean; readonly lineEnd: boolean },
): Span[] => {
  const spans: Span[] = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    // In a cell a pipe ends the cell, and so the URL.
    const pipe = cell ? text.indexOf("|", at) : -1;
    const url =
      (char === "h" || char === "H") && (at > 0 || around.urlAfter)
        ? bareUrlAt(pipe === -1 ? text : text.slice(0, pipe), at)
        : null;
    if (url === null) {
      plain += char;
      at += 1;
      continue;
    }
    const end = at + url.length;
    const lineStart = text.lastIndexOf("\n", at - 1);
    const lineEnd = text.indexOf("\n", end);
    const alone =
      (lineStart !== -1 || around.lineStart) &&
      text.slice(lineStart + 1, at).trim() === "" &&
      (lineEnd !== -1 || around.lineEnd) &&
      text.slice(end, lineEnd === -1 ? text.length : lineEnd).trim() === "";
    if (plain !== "") spans.push({ kind: "text", text: plain });
    plain = "";
    spans.push(bareUrlSpan(url, alone));
    at = end;
  }
  if (plain !== "") spans.push({ kind: "text", text: plain });
  return spans;
};

const joined = (spans: readonly Span[]): Span[] => {
  const out: Span[] = [];
  for (const span of spans) {
    const last = out.at(-1);
    if (span.kind === "text" && span.text === "") continue;
    if (span.kind === "text" && last?.kind === "text") {
      out[out.length - 1] = { kind: "text", text: last.text + span.text };
    } else if (span.kind === "code" && last?.kind === "code") {
      out[out.length - 1] = { kind: "code", text: last.text + span.text };
    } else if (isMarked(span) && last?.kind === span.kind) {
      out[out.length - 1] = { kind: span.kind, spans: joined([...last.spans, ...span.spans]) };
    } else out.push(span);
  }
  return out;
};

const canonicalSpans = (
  spans: readonly Span[],
  inLink: boolean,
  place: Place,
  within: readonly Span["kind"][] = [],
): Span[] => {
  const out: Span[] = [];
  for (const span of spans) {
    switch (span.kind) {
      case "text":
        out.push({
          kind: "text",
          text: place === "paragraph" ? span.text : span.text.replaceAll("\n", " "),
        });
        break;
      case "code":
        if (span.text !== "") out.push({ kind: "code", text: span.text.replaceAll("\n", " ") });
        break;
      case "strong":
      case "emphasis":
      case "strike": {
        // A mark inside the same mark adds nothing, and can't be written.
        if (within.includes(span.kind)) {
          out.push(...canonicalSpans(span.spans, inLink, place, within));
          break;
        }
        const inner = canonicalSpans(span.spans, inLink, place, [...within, span.kind]);
        const first = inner[0];
        if (first?.kind === "text") {
          const lead = /^\s*/.exec(first.text)?.[0] ?? "";
          out.push({ kind: "text", text: lead });
          inner[0] = { kind: "text", text: first.text.slice(lead.length) };
        }
        const last = inner.at(-1);
        let trail = "";
        if (last?.kind === "text") {
          trail = /\s*$/.exec(last.text)?.[0] ?? "";
          inner[inner.length - 1] = {
            kind: "text",
            text: last.text.slice(0, -trail.length || undefined),
          };
        }
        const kept = joined(inner);
        if (kept.length > 0) out.push({ kind: span.kind, spans: kept });
        out.push({ kind: "text", text: trail });
        break;
      }
      case "link":
        // A link the page won't open has no URL to write: it's its text.
        if (span.url === null) out.push(...canonicalSpans(span.spans, inLink, place, within));
        else {
          const inner = canonicalSpans(span.spans, true, place, within);
          out.push({ kind: "link", url: span.url, spans: inner });
        }
        break;
      case "image":
      case "video": {
        const alt = span.text.replace(/\s+/g, " ").trim();
        const { size, ...rest } = span;
        // Its size is written in an `<img>` tag, which can't hold every alt text or URL.
        const sized = size !== undefined && quoteFor(alt, span.url) !== null;
        out.push(sized ? { ...span, text: alt } : { ...rest, text: alt });
        break;
      }
    }
  }
  const merged = joined(out).map(
    (span): Span =>
      span.kind === "text" ? { kind: "text", text: span.text.replace(/[ \t]+\n/g, "\n") } : span,
  );
  if (inLink) return merged;
  return joined(
    merged.flatMap((span, at) =>
      span.kind === "text"
        ? linkify(span.text, place === "cell", {
            urlAfter: at === 0 || isMarked(merged[at - 1]),
            lineStart: at === 0,
            lineEnd: at === merged.length - 1,
          })
        : [span],
    ),
  );
};

/** Spans with the whitespace a block's text loses at its ends taken off. */
const trimmed = (spans: readonly Span[]): Span[] => {
  const out = [...spans];
  const first = out[0];
  if (first?.kind === "text") out[0] = { kind: "text", text: first.text.trimStart() };
  const last = out.at(-1);
  if (last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text.trimEnd() };
  return joined(out);
};

const blockSpans = (spans: readonly Span[], place: Place) =>
  trimmed(canonicalSpans(trimmed(spans), false, place));

const validLanguage = (language: string | null): string | null =>
  language !== null && /^[^\s`]+$/.test(language) && language !== "suggestion" ? language : null;

const canonicalBlock = (block: BodyBlock): BodyBlock | null => {
  switch (block.kind) {
    case "paragraph": {
      const spans = blockSpans(block.spans, "paragraph");
      return spans.length === 0 ? null : { kind: "paragraph", spans };
    }
    case "heading":
      return {
        kind: "heading",
        level: Math.min(6, Math.max(1, Math.trunc(block.level))),
        spans: blockSpans(block.spans, "heading"),
      };
    case "code":
      return { kind: "code", language: validLanguage(block.language), text: block.text };
    case "quote":
      return { kind: "quote", blocks: canonicalBlocks(block.blocks) };
    case "list":
      return block.items.length === 0
        ? null
        : {
            ...block,
            items: block.items.map((item) => ({ ...item, blocks: canonicalBlocks(item.blocks) })),
          };
    case "table":
      return {
        kind: "table",
        align: block.align,
        head: block.align.map((_, at) => blockSpans(block.head[at] ?? [], "cell")),
        rows: block.rows.map((row) =>
          block.align.map((_, at) => blockSpans(row[at] ?? [], "cell")),
        ),
      };
    case "suggestion":
    case "rule":
      return block;
  }
};

const canonicalBlocks = (blocks: readonly BodyBlock[]): BodyBlock[] =>
  blocks.flatMap((block) => canonicalBlock(block) ?? []);

// Writing spans.

type Mode = "plain" | "escaped";

interface SpanContext {
  readonly mode: Mode;
  /** In a table's cell, where a pipe ends the cell. */
  readonly cell: boolean;
}

/** `&` written so neither the parser nor a host reads an entity from it. */
const ampersands = (text: string) =>
  text.replace(/&/g, (amp, at: number) => (ENTITY.test(text.slice(at)) ? "&amp;" : amp));

/**
 * Escaped, a mark's characters too, which a mark around a link or an image would close on, and in
 * a cell a pipe, which would end the cell.
 */
const marks = (text: string, context: SpanContext) => {
  const piped = context.cell ? text.replaceAll("|", "\\|") : text;
  return context.mode === "escaped" ? piped.replace(/[*_~]/g, "\\$&") : piped;
};

/** A link's or an image's destination, read back by the parser as `url`. */
const destination = (url: string, context: SpanContext): string => {
  let depth = 0;
  let balanced = true;
  for (const char of url) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth < 0) balanced = false;
  }
  const escaped = marks(url.replaceAll("\\", "\\\\"), context);
  const parens = balanced && depth === 0 ? escaped : escaped.replace(/[()]/g, "\\$&");
  return ampersands(parens);
};

/** An image's alt text inside `![…]`. */
const altText = (alt: string, context: SpanContext) =>
  ampersands(marks(alt.replaceAll("\\", "\\\\").replace(/[[\]`]/g, "\\$&"), context));

const codeSpan = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad =
    text.startsWith("`") ||
    text.endsWith("`") ||
    (text.length > 2 && text.startsWith(" ") && text.endsWith(" "));
  return pad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
};

const lastOf = (text: string | undefined) => (text === undefined ? undefined : text.at(-1));

const escapeText = (
  text: string,
  context: SpanContext,
  before: string | undefined,
  after: string | undefined,
): string => {
  const escaped = context.mode === "escaped";
  let out = "";
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? "";
    const next = text[at + 1] ?? after;
    const previous = at === 0 ? before : text[at - 1];
    if (char === "\\") {
      // At the end of a run, what follows may be a mark's or a link's closing character.
      out += next === undefined || PUNCTUATION.test(next) || next === "\n" ? "\\\\" : "\\";
    } else if (char === "`") out += "\\`";
    else if (char === "<") out += next !== undefined && /[A-Za-z/!?]/.test(next) ? "&lt;" : "<";
    else if (char === "&") out += ENTITY.test(text.slice(at)) ? "&amp;" : "&";
    else if (char === "!" && next === "[") out += "\\!";
    // A line with nothing on it would end the paragraph; a backslash ending a line is a break.
    else if (char === "\n" && previous === "\n") out += "\\\n";
    else if (char === "|" && (context.cell || escaped)) out += "\\|";
    else if (escaped && "*~[]".includes(char)) out += `\\${char}`;
    // Not a URL the hosts would link, as the text it was.
    else if (
      escaped &&
      char === ":" &&
      /https?$/i.test(text.slice(0, at)) &&
      text.startsWith("//", at + 1)
    ) {
      out += "\\:";
    } else if (escaped && char === "_" && !(isWord(previous) && isWord(next))) out += "\\_";
    else out += char;
  }
  return out;
};

/** A span other than text, whose escaping depends on what's around it. */
const writeSpan = (
  span: Span,
  context: SpanContext,
  before: Span | undefined,
  after: Span | undefined,
): string => {
  switch (span.kind) {
    case "text":
      return span.text;
    case "code":
      return codeSpan(span.text);
    case "strong":
      return `**${writeSpans(span.spans, context)}**`;
    case "emphasis": {
      const inner = writeSpans(span.spans, context);
      // `_` can't open or close against a letter, as in `snake_case`, and an `_` in a URL inside
      // would close it; `*` can and wouldn't.
      const touches =
        (before?.kind === "text" && isWord(before.text.at(-1))) ||
        (after?.kind === "text" && isWord(after.text[0]));
      const marker = touches || /(?<!\\)_(?![\p{L}\p{N}])/u.test(inner) ? "*" : "_";
      return `${marker}${inner}${marker}`;
    }
    case "strike":
      return `~~${writeSpans(span.spans, context)}~~`;
    case "link": {
      const [only] = span.spans;
      const { url } = span;
      // A backtick in a URL could pair with one after it as a code span's.
      const bare = only?.kind === "text" && !only.text.includes("`") ? only.text : null;
      // Bare, it's the link the hosts make of it, which the page won't open unless it's http(s).
      if (span.spans.length === 1 && bare !== null && linkUrl(bare) === url) {
        if (context.mode === "plain" && bareUrlAt(bare, 0) === bare) return bare;
        if (AUTOLINK.test(bare)) return `<${bare}>`;
      }
      if (url === null) return writeSpans(span.spans, context);
      return `[${writeSpans(span.spans, context)}](${destination(url, context)})`;
    }
    case "image": {
      const { size, url, text } = span;
      const quote = quoteFor(text, url);
      if (size !== undefined && quote !== null) {
        return `<img width="${size.width}" height="${size.height}" src="${url}" alt=${quote}${text}${quote}>`;
      }
      return `![${altText(text, context)}](${url === null ? "" : destination(url, context)})`;
    }
    case "video":
      return span.url ?? "";
  }
};

const writeSpans = (spans: readonly Span[], context: SpanContext): string => {
  const outputs = spans.map((span, at) =>
    span.kind === "text" ? "" : writeSpan(span, context, spans[at - 1], spans[at + 1]),
  );
  for (let at = spans.length - 1; at >= 0; at -= 1) {
    const span = spans[at];
    if (span?.kind === "text") {
      outputs[at] = escapeText(span.text, context, lastOf(outputs[at - 1]), outputs[at + 1]?.[0]);
    }
  }
  return outputs.join("");
};

const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** A heading, list item, quote, fence, rule or table a line of text would start, read as text. */
const escapeLineStart = (line: string): string => {
  const indent = /^ {0,3}/.exec(line)?.[0] ?? "";
  const rest = line.slice(indent.length);
  const at = (offset: number) => `${indent}${rest.slice(0, offset)}\\${rest.slice(offset)}`;
  if (/^#{1,6}(?:\s|$)/.test(rest) || rest.startsWith(">")) return at(0);
  if (RULE.test(rest)) return at(0);
  if (/^[-+*](?:\s|$)/.test(rest) || /^=+[ \t]*$/.test(rest) || /^~{3,}/.test(rest)) return at(0);
  if (/^\[(?:[^\]\\]|\\.)*\]:/.test(rest)) return at(0);
  const number = /^\d{1,9}(?=[.)](?:\s|$))/.exec(rest);
  return number === null ? line : at(number[0].length);
};

/** The text spans read as, without their marks. */
const flat = (spans: readonly Span[]): Span[] =>
  joined(
    spans.map((span): Span => {
      if (span.kind === "text" || span.kind === "code") return { kind: "text", text: span.text };
      if ("spans" in span) return { kind: "text", text: plainOf(span.spans) };
      return { kind: "text", text: span.kind === "video" ? (span.url ?? "") : span.text };
    }),
  );

const plainOf = (spans: readonly Span[]): string =>
  spans.map((span) => ("spans" in span ? plainOf(span.spans) : span.text)).join("");

/**
 * Spans written plainly when they read back the same, escaped when they don't, and as their text
 * alone when even that doesn't: a few spans can't be written so the parser reads them back, such as
 * a URL with a backtick inside a strikethrough.
 */
const firstReadBack = (
  spans: readonly Span[],
  place: Place,
  write: (spans: readonly Span[], mode: Mode) => string,
  readsAs: (text: string, spans: readonly Span[]) => boolean,
): string => {
  const plain = write(spans, "plain");
  if (readsAs(plain, spans)) return plain;
  const escaped = write(spans, "escaped");
  if (readsAs(escaped, spans)) return escaped;
  const text = blockSpans(flat(spans), place);
  return same(text, spans) ? escaped : firstReadBack(text, place, write, readsAs);
};

const writeParagraph = (spans: readonly Span[]): string =>
  firstReadBack(
    spans,
    "paragraph",
    (some, mode) =>
      writeSpans(some, { mode, cell: false }).split("\n").map(escapeLineStart).join("\n"),
    (text, some) => same(parseBlocks(text), [{ kind: "paragraph", spans: some }]),
  );

const writeHeading = (level: number, spans: readonly Span[]): string => {
  const hashes = "#".repeat(level);
  return firstReadBack(
    spans,
    "heading",
    (some, mode) => {
      // A run of `#` at its end would be read as the heading's closing marks.
      const text = writeSpans(some, { mode, cell: false }).replace(
        /(^|[ \t])(#+[ \t]*)$/,
        "$1\\$2",
      );
      return text === "" ? hashes : `${hashes} ${text}`;
    },
    (text, some) => same(parseBlocks(text), [{ kind: "heading", level, spans: some }]),
  );
};

const writeCell = (spans: readonly Span[]): string =>
  firstReadBack(
    spans,
    "cell",
    (some, mode) => {
      const text = writeSpans(some, { mode, cell: true });
      // A cell of dashes would make its row read as the one under a header.
      return DELIMITER_CELL.test(text) ? `\\${text}` : text;
    },
    (text, some) => {
      const [table] = parseBlocks(`| ${text} |\n| --- |`);
      return table?.kind === "table" && same(table.head, [some]);
    },
  );

const ALIGN: Record<Exclude<TableAlign, null>, string> = {
  left: ":---",
  center: ":---:",
  right: "---:",
};

const writeTable = (block: Extract<BodyBlock, { kind: "table" }>): string => {
  const row = (cells: readonly (readonly Span[])[]) =>
    `| ${block.align.map((_, at) => writeCell(cells[at] ?? [])).join(" | ")} |`;
  return [
    row(block.head),
    `| ${block.align.map((align) => (align === null ? "---" : ALIGN[align])).join(" | ")} |`,
    ...block.rows.map(row),
  ].join("\n");
};

/** A fence longer than any run of backticks a line starts with, so none of them closes it. */
const fenceOf = (lines: readonly string[]): string =>
  "`".repeat(Math.max(2, ...lines.map((line) => /^\s*(`*)/.exec(line)?.[1]?.length ?? 0)) + 1);

/** A task's box or a list item's marker that a paragraph's text would start, read as text. */
const TASK = /^\[[ xX]\](?:\s|$)/;

const writeItem = (item: ListItem, marker: string): string => {
  const body = writeBlocks(item.blocks);
  const lines = body === "" ? [] : body.split("\n");
  const [first = "", ...rest] = lines;
  const head = item.checked === null && TASK.test(first) ? `\\${first}` : first;
  const box = item.checked === null ? "" : item.checked ? "[x]" : "[ ]";
  let content = [box, head].filter((part) => part !== "").join(" ");
  // Four spaces in, as Python-Markdown nests, and as far as the item's content starts.
  const indent = rest.length === 0 ? marker.length + 1 : Math.max(4, marker.length + 1);
  const gap = " ".repeat(indent - marker.length);
  // A bullet and dashes or stars after it would read as a rule: `- ---`.
  if (RULE.test(`${marker}${gap}${content}`)) {
    content = item.blocks[0]?.kind === "rule" ? (marker === "*" ? "---" : "***") : `\\${content}`;
  }
  if (rest.length === 0) return content === "" ? marker : `${marker}${gap}${content}`;
  return [
    `${marker}${gap}${content}`,
    ...rest.map((line) => (line === "" ? "" : `${" ".repeat(indent)}${line}`)),
  ].join("\n");
};

/** The marker the last item of a block before starts its line with, so a list after differs. */
const lastMarker = (written: string | undefined): string | null => {
  const lines = (written ?? "").split("\n");
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = lines[at] ?? "";
    if (line === "" || line.startsWith(" ")) continue;
    return /^(?:([-*+])|\d{1,9}([.)]))(?:[ \t]|$)/.exec(line)?.slice(1).find(Boolean) ?? null;
  }
  return null;
};

const writeList = (block: Extract<BodyBlock, { kind: "list" }>, before: string | undefined) => {
  const [usual, other] = block.ordered ? [".", ")"] : ["-", "*"];
  // A list straight after one with the same marker would be read as more of it.
  const mark = lastMarker(before) === usual ? other : usual;
  return block.items
    .map((item, at) => writeItem(item, block.ordered ? `${block.start + at}${mark}` : mark))
    .join("\n");
};

const writeBlock = (block: WrittenBlock, before: string | undefined): string => {
  switch (block.kind) {
    case "raw":
      return block.source;
    case "paragraph":
      return writeParagraph(block.spans);
    case "heading":
      return writeHeading(block.level, block.spans);
    case "code": {
      const lines = block.text.split("\n");
      const fence = fenceOf(lines);
      return [`${fence}${block.language ?? ""}`, ...lines, fence].join("\n");
    }
    case "suggestion": {
      const fence = fenceOf(block.lines);
      return [`${fence}suggestion`, ...block.lines, fence].join("\n");
    }
    case "quote":
      return writeBlocks(block.blocks)
        .split("\n")
        .map((line) => (line === "" ? ">" : `> ${line}`))
        .join("\n");
    case "list":
      return writeList(block, before);
    case "table":
      return writeTable(block);
    case "rule":
      return "---";
  }
};

/** Each block as written, given the ones before it, or null for one that writes nothing. */
const writeEach = (blocks: readonly WrittenBlock[]): (string | null)[] => {
  let before: string | undefined;
  return blocks.map((block) => {
    const canonical = block.kind === "raw" ? block : canonicalBlock(block);
    if (canonical === null) return null;
    const text = writeBlock(canonical, before);
    if (text === "") return null;
    before = text;
    return text;
  });
};

const writeBlocks = (blocks: readonly WrittenBlock[]): string =>
  writeEach(blocks)
    .filter((text) => text !== null)
    .join("\n\n");

/**
 * A body's blocks as Markdown that reads back as the same blocks. Raw blocks are written as they
 * are; the others in one spelling, so writing what this reads gives the same text again.
 */
export const writeBody = (blocks: readonly WrittenBlock[]): string => writeBlocks(blocks);

const lossless = (spans: readonly Span[]): boolean =>
  spans.every((span) => {
    if (span.kind === "link") return span.url !== null && lossless(span.spans);
    if (span.kind === "image" || span.kind === "video") return span.url !== null;
    return !("spans" in span) || lossless(span.spans);
  });

const losslessBlock = (block: BodyBlock): boolean => {
  switch (block.kind) {
    case "paragraph":
    case "heading":
      return lossless(block.spans);
    case "quote":
      return block.blocks.every(losslessBlock);
    case "list":
      return block.items.every((item) => item.blocks.every(losslessBlock));
    case "table":
      return [block.head, ...block.rows].every((row) => row.every(lossless));
    case "code":
    case "suggestion":
    case "rule":
      return true;
  }
};

/**
 * A body's blocks for editing. Opened, a block that wouldn't be written back as it is stays raw,
 * so opening a comment never changes what it says: a link to another scheme than http(s), an
 * image from outside the host's store, HTML, an unclosed fence, or Markdown spelled another way.
 * Pasted, only a block the parser loses part of stays raw, and the rest reads as the field shows
 * it.
 */
export const readBody = (body: string, read: "opened" | "pasted"): WrittenBlock[] => {
  const sourced = parseSourced(body);
  const written = writeEach(sourced.map((one) => one.block));
  return sourced.map(({ block, source }, at) => {
    const held = read === "opened" ? written[at] === source : losslessBlock(block);
    return held ? block : { kind: "raw", source };
  });
};
