import { describe, expect, it } from "vitest";
import { readBody, type WrittenBlock, writeBody } from "./body-markdown.ts";
import { type BodyBlock, linkUrl, parseBlocks, type Span } from "./thread-body.ts";

const text = (value: string): Span => ({ kind: "text", text: value });
const paragraph = (...spans: Span[]): BodyBlock => ({ kind: "paragraph", spans });
const ASSET = "https://github.com/user-attachments/assets/771a3d24-9ce2-4554-96da-50a773965ff5";

/** Written, then read back: the blocks it gives, which should be the ones written. */
const roundTrip = (blocks: readonly BodyBlock[]) => parseBlocks(writeBody(blocks));

describe("writeBody", () => {
  it("writes each kind of block apart from the next by a blank line", () => {
    const blocks: BodyBlock[] = [
      { kind: "heading", level: 3, spans: [text("Why")] },
      paragraph(
        { kind: "strong", spans: [text("Guard")] },
        text(" the "),
        { kind: "emphasis", spans: [text("null")] },
        text(", "),
        { kind: "strike", spans: [text("not")] },
        text(" "),
        { kind: "code", text: "retry()" },
        text(" and "),
        { kind: "link", url: "https://example.com/a", spans: [text("this")] },
      ),
      { kind: "quote", blocks: [paragraph(text("quoted"))] },
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [
          { checked: null, blocks: [paragraph(text("one"))] },
          { checked: null, blocks: [paragraph(text("two"))] },
        ],
      },
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [{ checked: null, blocks: [paragraph(text("three"))] }],
      },
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [
          { checked: true, blocks: [paragraph(text("done"))] },
          { checked: false, blocks: [] },
        ],
      },
      { kind: "code", language: "ts", text: "const a = 1;\n\n  return a;" },
      { kind: "rule" },
      {
        kind: "table",
        align: [null, "center"],
        head: [[text("a")], [text("b|c")]],
        rows: [[[{ kind: "code", text: "x" }], []]],
      },
      { kind: "suggestion", lines: ["  if (payment === null) {"] },
    ];
    const body = writeBody(blocks);
    expect(body).toBe(
      [
        "### Why",
        "",
        "**Guard** the _null_, ~~not~~ `retry()` and [this](https://example.com/a)",
        "",
        "> quoted",
        "",
        "- one",
        "- two",
        "",
        "3. three",
        "",
        "- [x] done",
        "- [ ]",
        "",
        "```ts",
        "const a = 1;",
        "",
        "  return a;",
        "```",
        "",
        "---",
        "",
        "| a | b\\|c |",
        "| --- | :---: |",
        "| `x` |  |",
        "",
        "```suggestion",
        "  if (payment === null) {",
        "```",
      ].join("\n"),
    );
    expect(parseBlocks(body)).toEqual(blocks);
  });

  it("escapes only what would start something", () => {
    const plain = "Set AWS_KEY and snake_case, 2 * 3, a ~ b, [x] or (y)!";
    expect(writeBody([paragraph(text(plain))])).toBe(plain);
    expect(writeBody([paragraph(text("_x_ and *y* and `z` and ~~w~~"))])).toBe(
      "\\_x\\_ and \\*y\\* and \\`z\\` and \\~\\~w\\~\\~",
    );
    expect(writeBody([paragraph(text("<b>bold</b> & &copy; a < b"))])).toBe(
      "&lt;b>bold&lt;/b> & &amp;copy; a < b",
    );
    expect(writeBody([paragraph(text("[link](https://x.test)"))])).toBe(
      "\\[link\\](<https://x.test>)",
    );
  });

  it("escapes a line of text that would start a block", () => {
    const lines = ["# not a heading", "> not a quote", "- not a list", "1. nor this", "---", "==="];
    const body = writeBody([paragraph(text(`a\n${lines.join("\n")}`))]);
    expect(body).toBe(
      [
        "a",
        "\\# not a heading",
        "\\> not a quote",
        "\\- not a list",
        "1\\. nor this",
        "\\---",
        "\\===",
      ].join("\n"),
    );
    expect(roundTrip([paragraph(text(`a\n${lines.join("\n")}`))])).toEqual([
      paragraph(text(`a\n${lines.join("\n")}`)),
    ]);
  });

  it("writes a bare URL bare, and a link on its own text in angle brackets where bare won't do", () => {
    const url = "https://example.com/a";
    const link: Span = { kind: "link", url, spans: [text(url)] };
    expect(writeBody([paragraph(text("see "), link, text("."))])).toBe(`see ${url}.`);
    expect(writeBody([paragraph({ kind: "code", text: "x" }, link)])).toBe(`\`x\`<${url}>`);
    // Typed in text, it's the link the hosts make of it.
    expect(roundTrip([paragraph(text(`see ${url}`))])).toEqual([
      paragraph(text("see "), { kind: "link", url: linkUrl(url), spans: [text(url)] }),
    ]);
  });

  it("writes a GitHub video alone on its line, and an image with its size as a tag", () => {
    const blocks: BodyBlock[] = [
      paragraph(text("Before\n"), { kind: "video", text: "", url: ASSET }, text("\nafter")),
      paragraph(
        { kind: "image", text: "Screenshot", url: ASSET, size: { width: 819, height: 401 } },
        text(" and "),
        { kind: "image", text: "diagram [1]", url: ASSET },
      ),
    ];
    expect(writeBody(blocks)).toBe(
      `Before\n${ASSET}\nafter\n\n<img width="819" height="401" src="${ASSET}" alt="Screenshot"> and ![diagram \\[1\\]](${ASSET})`,
    );
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("indents an item of several lines four spaces, as Python-Markdown nests", () => {
    const blocks: BodyBlock[] = [
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [
          {
            checked: null,
            blocks: [
              paragraph(text("first\nline")),
              {
                kind: "list",
                ordered: true,
                start: 1,
                items: [{ checked: null, blocks: [paragraph(text("nested"))] }],
              },
              { kind: "code", language: null, text: "code" },
            ],
          },
          { checked: null, blocks: [paragraph(text("[ ] not a task"))] },
        ],
      },
    ];
    expect(writeBody(blocks)).toBe(
      [
        "-   first",
        "    line",
        "",
        "    1. nested",
        "",
        "    ```",
        "    code",
        "    ```",
        "- \\[ ] not a task",
      ].join("\n"),
    );
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("writes two lists in a row with different markers, so they stay two", () => {
    const list = (ordered: boolean): BodyBlock => ({
      kind: "list",
      ordered,
      start: 1,
      items: [{ checked: null, blocks: [paragraph(text("x"))] }],
    });
    const blocks = [list(false), list(false), list(false), list(true), list(true)];
    expect(writeBody(blocks)).toBe("- x\n\n* x\n\n- x\n\n1. x\n\n1) x");
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("fences code and a suggestion longer than any run of backticks in them", () => {
    const blocks: BodyBlock[] = [
      { kind: "code", language: "md", text: "```js\n  ````\n```" },
      { kind: "suggestion", lines: ["````", "x"] },
      { kind: "suggestion", lines: [] },
    ];
    expect(writeBody(blocks)).toBe(
      "`````md\n```js\n  ````\n```\n`````\n\n`````suggestion\n````\nx\n`````\n\n```suggestion\n```",
    );
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("keeps a heading's closing hashes and a code span's backticks as text", () => {
    const blocks: BodyBlock[] = [
      { kind: "heading", level: 2, spans: [text("C# and #")] },
      paragraph({ kind: "code", text: "`a`" }, text(" "), { kind: "code", text: "  b  " }),
    ];
    expect(writeBody(blocks)).toBe("## C# and \\#\n\n`` `a` `` `   b   `");
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("moves spaces out of a mark and leaves out what writes nothing", () => {
    expect(
      writeBody([
        paragraph(text("a"), { kind: "strong", spans: [text(" b ")] }, text("c")),
        paragraph(text("  ")),
        { kind: "list", ordered: false, start: 1, items: [] },
      ]),
    ).toBe("a **b** c");
  });

  it("joins code spans in a row and leaves out empty ones", () => {
    const code = (value: string): Span => ({ kind: "code", text: value });
    expect(
      writeBody([paragraph(code("a"), code("b"), code(""), { kind: "strong", spans: [] })]),
    ).toBe("`ab`");
  });

  it("writes a line break that would leave a line empty as a backslash", () => {
    const blocks = [paragraph(text("a\n\nb"))];
    expect(writeBody(blocks)).toBe("a\n\\\nb");
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("keeps a line of text that would define a link reference as text", () => {
    const blocks = [paragraph(text("[x]: https://example.com/"))];
    expect(writeBody(blocks)).toBe("\\[x]: https://example.com/");
  });

  it("keeps an item's dashes from reading as a rule", () => {
    const item = (block: BodyBlock) => ({ checked: null, blocks: [block] });
    const blocks: BodyBlock[] = [
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [item({ kind: "rule" }), item(paragraph(text("--")))],
      },
      { kind: "list", ordered: false, start: 1, items: [item({ kind: "rule" })] },
    ];
    expect(writeBody(blocks)).toBe("- ***\n- \\--\n\n* ---");
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("writes an image's alt in the quotes it doesn't hold, and in brackets when it holds both", () => {
    const image = (alt: string): Span => ({
      kind: "image",
      text: alt,
      url: ASSET,
      size: { width: 2, height: 1 },
    });
    expect(writeBody([paragraph(image('say "hi"'))])).toBe(
      `<img width="2" height="1" src="${ASSET}" alt='say "hi"'>`,
    );
    expect(writeBody([paragraph(image(`it's "x"`))])).toBe(`![it's "x"](${ASSET})`);
  });

  it("falls back to the text of spans it can't write so they read back", () => {
    const url = "https://example.com/a_(b)";
    const link: Span = { kind: "link", url, spans: [text(url)] };
    const blocks = [paragraph({ kind: "emphasis", spans: [{ kind: "strong", spans: [link] }] })];
    expect(roundTrip(blocks)).toEqual([paragraph(link)]);
  });

  it("writes a link the page won't open as its text, and a raw block as it is", () => {
    expect(
      writeBody([
        paragraph({ kind: "link", url: null, spans: [text("run")] }),
        { kind: "raw", source: "[run](javascript:alert(1))" },
      ]),
    ).toBe("run\n\n[run](javascript:alert(1))");
  });
});

describe("readBody", () => {
  const raw = (source: string): WrittenBlock => ({ kind: "raw", source });

  it("keeps as raw each block the parser can't hold, opened or pasted", () => {
    const body = [
      "Run [this](javascript:alert(1)).",
      "",
      "![x](https://evil.test/a.png)",
      "",
      "```js",
      "never closed",
    ].join("\n");
    const blocks = [
      raw("Run [this](javascript:alert(1))."),
      raw("![x](https://evil.test/a.png)"),
      raw("```js\nnever closed"),
    ];
    expect(readBody(body, "opened")).toEqual(blocks);
    expect(readBody(body, "pasted")).toEqual(
      blocks.slice(0, 2).concat(paragraph(text("```js\nnever closed"))),
    );
    expect(writeBody(readBody(body, "opened"))).toBe(body);
  });

  it("keeps HTML and Markdown spelled another way as written when opened, and reads them pasted", () => {
    const body = "<b>bold</b>\n\n* one\n* two\n\n__strong__";
    expect(readBody(body, "opened")).toEqual([
      raw("<b>bold</b>"),
      raw("* one\n* two"),
      raw("__strong__"),
    ]);
    expect(writeBody(readBody(body, "pasted"))).toBe(
      "&lt;b>bold&lt;/b>\n\n- one\n- two\n\n**strong**",
    );
  });

  it("opens a draft written by stage 88's toolbar as blocks that write it back unchanged", () => {
    const draft = [
      "**Guard** the null, and _why_ ~~not~~ `x`.",
      "",
      "> quoted",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "2. second",
      "",
      "- [ ] task",
      "",
      "### Heading",
      "",
      "| a | b |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "```suggestion",
      "  if (payment === null) { // store credit",
      "```",
    ].join("\n");
    const blocks = readBody(draft, "opened");
    expect(blocks.some((block) => block.kind === "raw")).toBe(false);
    expect(writeBody(blocks)).toBe(draft);
  });

  it("reads pasted blocks of every kind, keeping only what loses a URL raw", () => {
    const body = [
      "> [a](https://example.com/)",
      "",
      "| [b](javascript:x) |",
      "| --- |",
      "",
      "```",
      "c",
      "```",
      "",
      "---",
      "",
      "- ![d](https://evil.test/d.png)",
    ].join("\n");
    expect(readBody(body, "pasted").map((block) => block.kind)).toEqual([
      "quote",
      "raw",
      "code",
      "rule",
      "raw",
    ]);
  });

  it("reads two lists this writes in a row as blocks, not raw", () => {
    const body = "- x\n\n* y";
    expect(readBody(body, "opened").map((block) => block.kind)).toEqual(["list", "list"]);
  });
});

// Generated documents: a seeded generator of our own, so a failure names a seed to replay.

const random = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

type Random = () => number;
const pick = <T>(next: Random, items: readonly T[]): T => {
  const item = items[Math.floor(next() * items.length)];
  if (item === undefined) throw new Error("empty choice");
  return item;
};

/** Words and the characters that start Markdown, never a space at either end. */
const WORDS = [
  "word",
  "AWS_KEY",
  "snake_case",
  "x",
  "42",
  "2 * 3",
  "a ~ b",
  "*",
  "_",
  "~",
  "~~",
  "`",
  "``",
  "\\",
  "\\*",
  "[",
  "]",
  "[x]",
  "(y)",
  "!",
  "![",
  "<",
  "<b>",
  "a<b",
  "&",
  "&amp;",
  "&copy;",
  "&#42;",
  "#",
  "#1",
  "C#",
  "|",
  "-",
  "+",
  ">",
  "1.",
  "2)",
  "=",
  ":",
  ".",
  "{: x }",
];

const words = (next: Random, count: number) =>
  Array.from({ length: 1 + Math.floor(next() * count) }, () => pick(next, WORDS)).join(" ");

const URLS = [
  "https://example.com/",
  "https://example.com/a_(b)",
  "https://example.com/?q=1&amp;x",
];

const inline = (next: Random, depth: number, inLink: boolean, cell: boolean): Span => {
  const roll = next();
  if (depth > 2 || roll < 0.45) return text(words(next, 3));
  if (roll < 0.55) {
    const code = words(next, 2);
    return { kind: "code", text: cell ? code.replaceAll("|", "!") : code };
  }
  if (roll < 0.8 || inLink) {
    const kind = pick(next, ["strong", "emphasis", "strike"] as const);
    return { kind, spans: [inline(next, depth + 1, inLink, cell)] };
  }
  if (roll < 0.9) {
    const url = pick(next, URLS);
    return next() < 0.5
      ? { kind: "link", url: linkUrl(url), spans: [text(url)] }
      : { kind: "link", url: linkUrl(url), spans: [inline(next, depth + 1, true, cell)] };
  }
  const alt = words(next, 2).replaceAll("\\", "").trim();
  return { kind: "image", text: alt, url: next() < 0.5 ? ASSET : null };
};

/** A run of spans: atoms apart by spaces, as written words are, and lines apart by line breaks. */
const spans = (next: Random, lines: boolean, cell = false): Span[] => {
  const out: Span[] = [];
  const count = 1 + Math.floor(next() * 4);
  for (let at = 0; at < count; at += 1) {
    if (at > 0) out.push(text(lines && next() < 0.25 ? "\n" : " "));
    out.push(inline(next, 0, false, cell));
  }
  return out;
};

/** The spans as the parser reads them: text joined, and a mark nested in itself flattened. */
const tidy = (spans: readonly Span[], outer: readonly string[] = []): Span[] => {
  const out: Span[] = [];
  for (const span of spans) {
    const inner: Span[] =
      "spans" in span
        ? outer.includes(span.kind)
          ? tidy(span.spans, outer)
          : [{ ...span, spans: tidy(span.spans, [...outer, span.kind]) }]
        : [span];
    for (const one of inner) {
      const last = out.at(-1);
      if (one.kind === "text" && last?.kind === "text") {
        out[out.length - 1] = text(last.text + one.text);
      } else out.push(one);
    }
  }
  return out;
};

const block = (next: Random, depth: number): BodyBlock => {
  const kinds =
    depth > 1
      ? (["paragraph", "paragraph", "heading", "code", "rule"] as const)
      : ([
          "paragraph",
          "paragraph",
          "heading",
          "code",
          "rule",
          "quote",
          "list",
          "table",
          "suggestion",
        ] as const);
  const kind = pick(next, kinds);
  switch (kind) {
    case "paragraph":
      return paragraph(...tidy(spans(next, true)));
    case "heading":
      return {
        kind: "heading",
        level: 1 + Math.floor(next() * 6),
        spans: tidy(spans(next, false)),
      };
    case "code":
      return {
        kind: "code",
        language: next() < 0.5 ? null : pick(next, ["ts", "py", "c++"]),
        text: Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
          pick(next, ["x", "  indented", "```", "````js", "", "> y", "- z"]),
        ).join("\n"),
      };
    case "suggestion":
      return depth === 0
        ? {
            kind: "suggestion",
            lines: Array.from({ length: Math.floor(next() * 3) }, () =>
              pick(next, ["  if (a) {", "", "```", "\tb"]),
            ),
          }
        : { kind: "rule" };
    case "rule":
      return { kind: "rule" };
    case "quote":
      return { kind: "quote", blocks: blocks(next, depth + 1, 2) };
    case "list": {
      const ordered = next() < 0.5;
      return {
        kind: "list",
        ordered,
        start: ordered ? Math.floor(next() * 12) : 1,
        items: Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
          checked: next() < 0.3 ? next() < 0.5 : null,
          blocks: blocks(next, depth + 1, 2),
        })),
      };
    }
    case "table": {
      const columns = 1 + Math.floor(next() * 3);
      const row = () =>
        Array.from({ length: columns }, () => (next() < 0.2 ? [] : tidy(spans(next, false, true))));
      return {
        kind: "table",
        align: Array.from({ length: columns }, () =>
          pick(next, [null, "left", "center", "right"] as const),
        ),
        head: row(),
        rows: Array.from({ length: Math.floor(next() * 3) }, row),
      };
    }
  }
};

const blocks = (next: Random, depth: number, most: number): BodyBlock[] =>
  Array.from({ length: 1 + Math.floor(next() * most) }, () => block(next, depth));

describe("writeBody on generated documents", () => {
  it("reads back as the blocks written, for any document the parser gives", () => {
    for (let seed = 1; seed <= 1500; seed += 1) {
      // What the parser makes of the written text is the canonical document; written again, it
      // must read back as itself.
      const generated = blocks(random(seed), 0, 5);
      const canonical = parseBlocks(writeBody(generated));
      const again = writeBody(canonical);
      expect({ seed, blocks: parseBlocks(again) }).toEqual({ seed, blocks: canonical });
    }
  });

  it("writes generated blocks so they read back unchanged", () => {
    for (let seed = 1; seed <= 1500; seed += 1) {
      const generated = blocks(random(seed), 0, 5);
      expect({ seed, blocks: parseBlocks(writeBody(generated)) }).toEqual({
        seed,
        blocks: generated,
      });
    }
  });

  it("is a fixed point on text: writing what it reads twice gives the same text", () => {
    const pieces = [
      ...WORDS,
      " ",
      " ",
      "\n",
      "\n\n",
      "**",
      "_",
      "> ",
      "- ",
      "1. ",
      "- [ ] ",
      "```",
      "```ts\n",
      "| a | b |\n| - | - |\n",
      "    ",
      ...URLS,
      ASSET,
      `![a](${ASSET})`,
      "[l](https://example.com)",
      "[j](javascript:x)",
    ];
    for (let seed = 1; seed <= 1500; seed += 1) {
      const next = random(seed);
      const body = Array.from({ length: 1 + Math.floor(next() * 30) }, () =>
        pick(next, pieces),
      ).join("");
      const once = writeBody(parseBlocks(body));
      expect({ seed, body, twice: writeBody(parseBlocks(once)) }).toEqual({
        seed,
        body,
        twice: once,
      });
    }
  });
});
