import { describe, expect, it } from "vitest";
import answer from "./fixtures/findings-answer.json" with { type: "json" };
import { closedFindings, FindingDraft, findingsSoFar } from "./index.ts";

/** A real findings answer, as Claude Code's StructuredOutput input and as the API's text. */
const whole = JSON.stringify(answer);
const spaced = JSON.stringify(answer.answer, null, 2);
const all = answer.answer.findings.map((one) => FindingDraft.parse(one));

describe("closedFindings", () => {
  it("reads every finding of a whole answer, wrapped or not", () => {
    expect(closedFindings(whole)).toEqual(all);
    expect(closedFindings(spaced)).toEqual(all);
    expect(closedFindings(`Here it is:\n\`\`\`json\n${spaced}\n\`\`\``)).toEqual(all);
  });

  it.each([
    ["the whole answer", whole],
    ["the answer as the API writes it", spaced],
  ])(
    "cut at every byte of %s, gives the findings closed before the cut and no other",
    (_, text) => {
      for (let cut = 0; cut <= text.length; cut++) {
        const found = closedFindings(text.slice(0, cut));
        expect(found).toEqual(all.slice(0, found.length));
      }
      expect(closedFindings(text.slice(0, -1)).length).toBe(all.length);
    },
  );

  it("gives none until an element of findings closes, nested arrays and escapes inside it", () => {
    const open =
      '{"pass":"findings","findings":[{"title":"Says \\"}]\\" and \\\\","explanation":"x",';
    expect(closedFindings(open)).toEqual([]);
    const lines = '"lines":{"hunkId":"h_1","side":"new","startLine":1,"line":2},';
    const rest = '"suggestion":["a]","[b"],"guidance":null}';
    const [found] = closedFindings(`${open}${lines}${rest}`);
    expect(found?.title).toBe('Says "}]" and \\');
    expect(found?.suggestion).toEqual(["a]", "[b"]);
  });

  it("leaves out an element the draft doesn't take, and reads on past it", () => {
    const valid = JSON.stringify(answer.answer.findings[0]);
    const text = `{"pass":"findings","findings":[{"title":1},${valid}]}`;
    expect(closedFindings(text)).toEqual(all.slice(0, 1));
  });

  it("reads only the findings array, not another key's", () => {
    const element = JSON.stringify(answer.answer.findings[0]);
    expect(closedFindings(`{"pass":"steps","steps":[${element}]}`)).toEqual([]);
    expect(closedFindings(`{"note":"\\"findings\\":[${element}","findings":[]}`)).toEqual([]);
  });

  it.each([
    ["a missing colon", '{"pass":"findings","findings" [ELEMENT]}'],
    ["a missing comma", '{"pass":"findings" "findings":[ELEMENT]}'],
    ["a bracket that closes nothing", '{"pass":"findings"],"findings":[ELEMENT]}'],
    ["a key that isn't a string", '{pass:"findings","findings":[ELEMENT]}'],
    ["a literal that isn't one", '{"pass":tru,"findings":[ELEMENT]}'],
    ["a number that isn't one", '{"pass":01,"findings":[ELEMENT]}'],
    ["a raw line break in a string", '{"pass":"find\nings","findings":[ELEMENT]}'],
    ["an escape JSON doesn't have", '{"pass":"\\x","findings":[ELEMENT]}'],
    ["a short unicode escape", '{"pass":"\\u12","findings":[ELEMENT]}'],
    ["a trailing comma", '{"pass":"findings",,"findings":[ELEMENT]}'],
  ])("gives nothing after %s, and never throws", (_, shape) => {
    const text = shape.replace("ELEMENT", JSON.stringify(answer.answer.findings[0]));
    expect(closedFindings(text)).toEqual([]);
  });

  it("never throws, and gives only findings of the answer, on any bytes or any mutation of it", () => {
    let seed = 86;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const alphabet = '{}[]",:\\ntrue0123456789e-.\u0000 ';
    const ends = answer.answer.findings.map((one) => {
      const element = JSON.stringify(one);
      return whole.indexOf(element) + element.length;
    });
    for (let round = 0; round < 2_000; round++) {
      const random = Array.from(
        { length: Math.floor(next() * 80) },
        () => alphabet[Math.floor(next() * alphabet.length)],
      ).join("");
      expect(() => closedFindings(random)).not.toThrow();
      const at = Math.floor(next() * whole.length);
      const mutated =
        whole.slice(0, at) +
        (alphabet[Math.floor(next() * alphabet.length)] ?? "") +
        whole.slice(at + 1);
      const found = closedFindings(mutated);
      // The findings that close before the mutated byte are read as they were; what comes after
      // it is read with what the mutation made of it, or not at all.
      const before = ends.filter((end) => end <= at).length;
      expect(found.length).toBeGreaterThanOrEqual(before);
      expect(found.slice(0, before)).toEqual(all.slice(0, before));
    }
  });
});

describe("findingsSoFar", () => {
  it("lists each closed finding's title, type and severity, but those left out, refs taken out", () => {
    const [first, second] = answer.answer.findings;
    const text = JSON.stringify({
      pass: "findings",
      findings: [
        { ...first, title: "Breaks the rule in g1" },
        { ...second, guidance: { ref: "p1", effect: "left-out" } },
        { ...first, title: "As p1 asks", guidance: { ref: "p1", effect: "raised" } },
      ],
    });
    const names = new Map([
      ["g1", "REVIEW.md"],
      ["p1", null],
    ]);
    expect(findingsSoFar(text, names)).toEqual([
      { title: "Breaks the rule in REVIEW.md", type: "contract", severity: "major" },
      { title: "As asks", type: "contract", severity: "major" },
    ]);
    expect(findingsSoFar(text.slice(0, 40), names)).toEqual([]);
  });
});
