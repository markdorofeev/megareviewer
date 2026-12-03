import { describe, expect, it } from "vitest";
import { bodyOf, docOf, openBody } from "./document.ts";
import { nodes } from "./schema.ts";

const kinds = (body: string) => {
  const names: string[] = [];
  openBody(body).forEach((node) => {
    names.push(node.type.name);
  });
  return names;
};

describe("the field's document", () => {
  it("holds every kind of block, and writes back a body it opened as it was", () => {
    const body = [
      "### Why",
      "",
      "**Guard** the _null_, ~~not~~ `x` and [**this** link](https://example.com/a)",
      "",
      "> quoted",
      ">",
      "> - in a quote",
      "",
      "- one",
      "- two",
      "",
      "3. three",
      "",
      "- [x] done",
      "- [ ] open",
      "",
      "```ts",
      "const a = 1;",
      "```",
      "",
      "---",
      "",
      "| a | b |",
      "| --- | :---: |",
      "| 1 | 2 |",
      "",
      "```suggestion",
      "  if (payment === null) {",
      "```",
    ].join("\n");
    expect(kinds(body)).toEqual([
      "heading",
      "paragraph",
      "blockquote",
      "bullet_list",
      "ordered_list",
      "bullet_list",
      "code_block",
      "horizontal_rule",
      "table",
      "suggestion",
    ]);
    expect(bodyOf(openBody(body))).toBe(body);
  });

  it("keeps what the parser can't hold as raw Markdown, written back byte for byte", () => {
    const body = [
      "Run [this](javascript:alert(1)).",
      "",
      "![x](https://evil.test/a.png)",
      "",
      "<details><summary>More</summary>hidden</details>",
      "",
      "```js",
      "never closed",
    ].join("\n");
    expect(kinds(body)).toEqual(["raw", "raw", "raw", "raw"]);
    expect(bodyOf(openBody(body))).toBe(body);
  });

  it("keeps a block the document can't hold as it is raw: a suggestion of one empty line", () => {
    const body = "```suggestion\n\n```";
    expect(kinds(body)).toEqual(["raw"]);
    expect(bodyOf(openBody(body))).toBe(body);
  });

  it("writes an empty document as nothing, and a suggestion of nothing as an empty block", () => {
    expect(bodyOf(openBody(""))).toBe("");
    expect(bodyOf(docOf([{ kind: "suggestion", lines: [] }]))).toBe("```suggestion\n```");
  });

  it("nests marks link, bold, italic, strikethrough from the outside in", () => {
    const body = "[**_~~a~~_** b](https://example.com/) and **`c`**";
    const doc = openBody(body);
    expect(doc.firstChild?.type).toBe(nodes.paragraph);
    expect(bodyOf(doc)).toBe(body);
  });

  it("opens a stage 88 draft with a list typed with Enter and saves it unchanged", () => {
    const draft = "**Guard** the null.\n\n- one\n- two\n\n```suggestion\n  x\n```";
    expect(bodyOf(openBody(draft))).toBe(draft);
  });
});
