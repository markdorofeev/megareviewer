import { describe, expect, it } from "vitest";
import { describeRefusedAnswer, MAX_DESCRIBED } from "./refused-answer.ts";

const refused = (errors: string) => `Output does not match required schema: ${errors}`;

describe("describeRefusedAnswer", () => {
  // The messages Claude Code gave in evals/spikes/schema-refusal.
  it.each([
    [
      '/verdict: must be equal to one of the allowed values: ["yes","no"]',
      'verdict must be one of "yes", "no"',
    ],
    ["root: must have required property 'note'", "the answer is missing note"],
    [
      "/answer/findings/0/severity: must be string, /answer/findings/1/line: must be integer,null",
      "answer.findings[0].severity must be a string; answer.findings[1].line must be a whole number or null",
    ],
    [
      "/answer: must have required property 'note', /answer: must have required property 'title', /answer: must NOT have additional properties",
      "answer is missing note and title; answer has a key, which it can't have",
    ],
    [
      '/answer/title: must NOT have more than 80 characters, /answer/count: must be >= 1, /answer/id: must match pattern "^f[0-9]+$", /answer/x: must be divisible by 2',
      "answer.title is longer than 80 characters; answer.count must be at least 1; answer.id doesn't match the pattern ^f[0-9]+$; answer.x: must be divisible by 2",
    ],
  ])("says %j plainly", (errors, said) => {
    expect(describeRefusedAnswer(refused(errors))).toBe(
      `It didn't match the answer's schema: ${said}`,
    );
  });

  // markdorofeev/delphi-code#2's steps pass, 27 Nov: the record kept 300 characters of the intent
  // shape's errors and none of the steps shape's.
  it("says an answer of several shapes fit none, the errors inside its own keys first", () => {
    expect(
      describeRefusedAnswer(
        refused(
          `/answer: must have required property 'intent', /answer: must NOT have additional properties ('steps' is not allowed), /answer: must NOT have additional properties ('flow' is not allowed), /answer/pass: must be equal to constant: "intent", /answer: must have required property 'findings', /answer: must NOT have additional properties ('steps' is not allowed), /answer/pass: must be equal to constant: "findings", /answer/steps/3/excerpts: must NOT have more than 2 items, /answer: must match a schema in anyOf`,
        ),
      ),
    ).toBe(
      'It fit none of the shapes an answer can have; Claude Code lists what each found wrong, the deepest first: answer.steps[3].excerpts has more than 2 items; answer.pass must be "intent"; answer.pass must be "findings"; answer is missing intent and findings; answer has steps and flow, which it can\'t have; answer fits none of the shapes it can have',
    );
  });

  it("counts what doesn't fit, never cutting one short", () => {
    const errors = Array.from(
      { length: 40 },
      (_, at) => `/answer/findings/${at}/severity: must be string`,
    ).join(", ");
    const said = describeRefusedAnswer(refused(errors)) ?? "";
    expect(said.length).toBeLessThanOrEqual(MAX_DESCRIBED + "; and 40 more".length);
    expect(said).toMatch(/must be a string; and \d+ more$/);
  });

  it("leaves a message that isn't a schema error to the caller", () => {
    expect(describeRefusedAnswer("Structured output tool is unavailable")).toBeNull();
  });
});
