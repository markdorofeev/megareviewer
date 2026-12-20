import { describe, expect, it } from "vitest";
import { fixCheckCases } from "./fix-check-cases.ts";
import { prepareFixCheck, scoreFixCheck } from "./fix-check-score.ts";

describe("the fix check's cases", () => {
  it.each(fixCheckCases.map((evalCase) => [evalCase.name, evalCase] as const))(
    "%s has a delta, the thread on a line of the head or outdated with its lines then, and a change since the review",
    (_, evalCase) => {
      const prepared = prepareFixCheck(evalCase);
      expect(prepared.input.hunks.length).toBeGreaterThan(0);
      if (evalCase.thread.outdated === true) {
        expect(prepared.checked.lines).toBeNull();
        expect(prepared.checked.linesThen).toEqual([evalCase.thread.lineText]);
      } else {
        expect(prepared.checked.lines).not.toBeNull();
      }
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
        "outdated-thread-fixed",
        "fix-restores-base",
        "thread-on-deleted-file",
        "near-miss",
      ]),
    );
  });
});

describe("the big PRs' shapes in the golden set", () => {
  const prepared = (name: string) => {
    const found = fixCheckCases.find((one) => one.name === name);
    if (found === undefined) throw new Error(`No case ${name}`);
    return prepareFixCheck(found);
  };

  it("shows a fix that restores the base as a gone hunk with the base's line back", () => {
    const gone = prepared("fix-restores-base").input.hunks.find((one) => one.class === "gone");
    expect(gone?.interdiff?.find((line) => line.kind === "add")?.text).toBe("  timeoutMs: 5000,");
  });

  it("says a thread's file was deleted", () => {
    expect(prepared("thread-on-deleted-file").input.files).toEqual([
      { path: "src/billing/cents.ts", content: null, leftOut: "deleted" },
    ]);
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
