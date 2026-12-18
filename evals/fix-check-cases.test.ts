import { describe, expect, it } from "vitest";
import { fixCheckCases } from "./fix-check-cases.ts";
import { prepareFixCheck, scoreFixCheck } from "./fix-check-score.ts";

describe("the fix check's cases", () => {
  it.each(fixCheckCases.map((evalCase) => [evalCase.name, evalCase] as const))(
    "%s has a delta, the thread on a line of the head, and a change since the review",
    (_, evalCase) => {
      const prepared = prepareFixCheck(evalCase);
      expect(prepared.input.hunks.length).toBeGreaterThan(0);
      expect(prepared.checked.lines).not.toBeNull();
      expect(prepared.checked.comments[0]?.reviewer).toBe(true);
      expect(evalCase.accepts.length).toBeGreaterThan(0);
    },
  );

  it("covers the stage's cases", () => {
    expect(fixCheckCases.map((one) => one.name)).toEqual(
      expect.arrayContaining([
        "fix-on-lines",
        "fix-in-caller",
        "done-reply-nothing-changed",
        "partial-fix",
        "reply-argues-no-change",
        "unrelated-push",
      ]),
    );
  });
});

describe("scoreFixCheck", () => {
  it("counts an addressed the label doesn't accept apart", () => {
    expect(scoreFixCheck("addressed", ["not-addressed"])).toEqual({
      right: false,
      falseAddressed: true,
    });
    expect(scoreFixCheck("partly", ["addressed"])).toEqual({ right: false, falseAddressed: false });
    expect(scoreFixCheck("addressed", ["addressed"])).toEqual({
      right: true,
      falseAddressed: false,
    });
  });
});
