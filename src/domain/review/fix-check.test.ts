import { describe, expect, it } from "vitest";
import { type DefinitionCalls, type FileChange, parseUnifiedDiff } from "../diff/index.ts";
import {
  checkAnswer,
  codeFacts,
  type FixAnswer,
  goneSince,
  type LastReview,
  linesThen,
  type ReviewThread,
  type SinceLastReview,
  sinceLastReview,
  threadsToCheck,
  writtenAt,
  writtenLines,
} from "./index.ts";

const parse = (diff: string): FileChange[] => {
  const files = parseUnifiedDiff(diff);
  if (!files.ok) throw new Error(`Bad diff at line ${files.error.line}`);
  return files.value;
};

const THEN = parse(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -1,3 +1,4 @@
 export function charge(amount) {
+  log(amount);
   return pay(amount);
 }
@@ -20,3 +21,4 @@
 export function refund(amount) {
+  audit(amount);
   return unpay(amount);
 }
`);

const NOW = parse(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -1,3 +1,5 @@
 export function charge(amount) {
+  if (amount <= 0) throw new Error("amount");
+  log(amount);
   return pay(amount);
 }
@@ -20,3 +22,4 @@
 export function refund(amount) {
+  audit(amount);
   return unpay(amount);
 }
diff --git a/src/charge.test.ts b/src/charge.test.ts
new file mode 100644
--- /dev/null
+++ b/src/charge.test.ts
@@ -0,0 +1,3 @@
+it("refuses nothing", () => {
+  expect(() => charge(0)).toThrow();
+});
`);

const LAST_REVIEW: LastReview = {
  headSha: "a".repeat(40),
  at: "2026-12-10T10:00:00Z",
  source: "host",
};

const delta = (): SinceLastReview => {
  const since = sinceLastReview(LAST_REVIEW, THEN, NOW);
  if (since === null) throw new Error("No delta");
  return since;
};

const [charge, refund] = NOW[0]?.hunks ?? [];
const [test] = NOW[1]?.hunks ?? [];
if (charge === undefined || refund === undefined || test === undefined) throw new Error("No hunks");

/** charge, refund, and the test that calls charge. */
const DEFINITIONS: DefinitionCalls[] = [
  { name: "charge", partIds: [charge.id], calls: [], requests: [] },
  { name: "refund", partIds: [refund.id], calls: [], requests: [] },
  { name: "", partIds: [test.id], calls: [0], requests: [] },
];

const graph = (definitionCalls = DEFINITIONS) => ({ files: NOW, parts: [], definitionCalls });

const thread = (changes: Partial<ReviewThread> = {}): ReviewThread => ({
  id: "T1",
  path: "src/charge.ts",
  side: "new",
  line: 3,
  startLine: null,
  originalLine: 2,
  resolved: false,
  resolvedBy: null,
  outdated: false,
  can: { reply: true, resolve: true },
  comments: [
    {
      id: "C1",
      author: { id: "u1", name: "Reviewer" },
      body: "Check the amount first",
      createdAt: "2026-12-09T10:00:00Z",
      originalCommit: null,
    },
  ],
  ...changes,
});

describe("the hunks", () => {
  it("are changed, seen and new", () => {
    expect(delta().hunks.map((hunk) => hunk.class)).toEqual(["changed", "seen", "new"]);
  });
});

describe("codeFacts", () => {
  it("is touched when a change is in the definition the thread's lines are in", () => {
    expect(codeFacts(thread(), delta(), graph())).toEqual({
      touched: true,
      tested: { path: "src/charge.test.ts", definition: "" },
    });
  });

  it("is touched by a change on the thread's own lines, with no definition known", () => {
    expect(codeFacts(thread({ line: 2 }), delta(), graph([]))).toEqual({
      touched: true,
      tested: null,
    });
  });

  it("is neither on a hunk the reviewer saw", () => {
    expect(codeFacts(thread({ line: 23 }), delta(), graph())).toEqual({
      touched: false,
      tested: null,
    });
  });

  it("isn't touched by a change in another definition", () => {
    expect(codeFacts(thread({ line: 3 }), delta(), graph([]))).toEqual({
      touched: false,
      tested: null,
    });
  });

  it("isn't tested by a test the reviewer already saw", () => {
    const seen: SinceLastReview = {
      ...delta(),
      hunks: delta().hunks.map((hunk) =>
        hunk.hunkId === test.id ? { ...hunk, class: "seen" } : hunk,
      ),
    };
    expect(codeFacts(thread(), seen, graph()).tested).toBeNull();
  });

  it("isn't tested by code that isn't a test", () => {
    const calls: DefinitionCalls[] = [
      { name: "charge", partIds: [charge.id], calls: [], requests: [] },
      { name: "refund", partIds: [refund.id], calls: [0], requests: [] },
    ];
    expect(codeFacts(thread(), delta(), graph(calls)).tested).toBeNull();
  });

  it("is neither for a thread the diff no longer places", () => {
    expect(codeFacts(thread({ line: null }), delta(), graph())).toEqual({
      touched: false,
      tested: null,
    });
  });

  it("reads a thread on a removed line by the base's numbers", () => {
    const base = parse(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,2 @@
 one
-two
 three
`);
    const since: SinceLastReview = {
      lastReview: LAST_REVIEW,
      hunks: [{ hunkId: base[0]?.hunks[0]?.id ?? charge.id, class: "new", interdiff: null }],
      gone: [],
    };
    const removed = thread({ path: "a.ts", side: "old", line: 2 });
    const facts = codeFacts(removed, since, { files: base, parts: [], definitionCalls: [] });
    expect(facts.touched).toBe(true);
  });
});

describe("checkAnswer", () => {
  const answer = (changes: Partial<FixAnswer> = {}): FixAnswer => ({
    verdict: "addressed",
    reason: "The amount is checked before paying.",
    lines: [{ path: "src/charge.ts", side: "new", startLine: 2, line: 2 }],
    ...changes,
  });

  it("keeps lines in a changed or new hunk", () => {
    const test = { path: "src/charge.test.ts", side: "new" as const, startLine: 1, line: 3 };
    const checked = checkAnswer(
      answer({ lines: [...answer().lines, test] }),
      thread(),
      delta(),
      NOW,
    );
    expect(checked).toEqual({
      verdict: "addressed",
      reason: "The amount is checked before paying.",
      lines: [...answer().lines, test],
      problems: [],
      notes: [],
    });
  });

  it("drops lines outside the delta, and says so", () => {
    const outside = { path: "src/charge.ts", side: "new" as const, startLine: 22, line: 25 };
    const checked = checkAnswer(
      answer({ verdict: "partly", lines: [outside, ...answer().lines] }),
      thread(),
      delta(),
      NOW,
    );
    expect(checked.verdict).toBe("partly");
    expect(checked.lines).toEqual(answer().lines);
    expect(checked.problems).toEqual([
      "Dropped src/charge.ts:22-25 (new): outside the lines the changes since the last review added or removed",
    ]);
  });

  it("clips a range that runs out of a hunk, and drops one that names another file or side", () => {
    const checked = checkAnswer(
      answer({
        verdict: "not-addressed",
        lines: [
          { path: "src/charge.ts", side: "new", startLine: 4, line: 9 },
          { path: "src/other.ts", side: "new", startLine: 2, line: 2 },
          { path: "src/charge.ts", side: "old", startLine: 40, line: 40 },
        ],
      }),
      thread(),
      delta(),
      NOW,
    );
    expect(checked.lines).toEqual([{ path: "src/charge.ts", side: "new", startLine: 4, line: 5 }]);
    expect(checked.notes).toEqual([
      "Clipped src/charge.ts:4-9 (new) to src/charge.ts:4-5 (new): the rest is not in the changes since the last review",
    ]);
    expect(checked.problems).toEqual([
      "Dropped src/other.ts:2 (new): not in the changes since the last review",
      "Dropped src/charge.ts:40 (old): not in the changes since the last review",
    ]);
    expect(checked.verdict).toBe("not-addressed");
  });

  it("clips a range one line past a hunk to the hunk", () => {
    const past = { path: "src/charge.ts", side: "new" as const, startLine: 1, line: 6 };
    const checked = checkAnswer(
      answer({ verdict: "not-addressed", lines: [past] }),
      thread(),
      delta(),
      NOW,
    );
    expect(checked.lines).toEqual([{ ...past, line: 5 }]);
    // A clip is the server reading the answer, not something wrong with it.
    expect(checked.problems).toEqual([]);
    expect(checked.notes).toHaveLength(1);
  });

  it("keeps a range across two hunks as its piece in each", () => {
    const since: SinceLastReview = {
      ...delta(),
      hunks: [
        { hunkId: charge.id, class: "new", interdiff: null },
        { hunkId: refund.id, class: "new", interdiff: null },
      ],
    };
    const across = { path: "src/charge.ts", side: "new" as const, startLine: 3, line: 24 };
    const checked = checkAnswer(
      answer({ verdict: "not-addressed", lines: [across] }),
      thread(),
      since,
      NOW,
    );
    expect(checked.lines).toEqual([
      { ...across, startLine: 3, line: 5 },
      { ...across, startLine: 22, line: 24 },
    ]);
    expect(checked.notes).toEqual([
      "Clipped src/charge.ts:3-24 (new) to src/charge.ts:3-5 (new), src/charge.ts:22-24 (new): the rest is not in the changes since the last review",
    ]);
  });

  it("rests an addressed on the lines the push changed, even in a hunk that's a whole new file", () => {
    const fileThen = parse(`diff --git a/src/limit.ts b/src/limit.ts
new file mode 100644
--- /dev/null
+++ b/src/limit.ts
@@ -0,0 +1,3 @@
+export const limit = (n) => {
+  return n;
+};
`);
    const fileNow = parse(`diff --git a/src/limit.ts b/src/limit.ts
new file mode 100644
--- /dev/null
+++ b/src/limit.ts
@@ -0,0 +1,4 @@
+export const limit = (n) => {
+  if (n < 0) throw new Error("n");
+  return n;
+};
`);
    const since = sinceLastReview(LAST_REVIEW, fileThen, fileNow);
    if (since === null) throw new Error("No delta");
    const on = (startLine: number, line: number) => ({
      path: "src/limit.ts",
      side: "new" as const,
      startLine,
      line,
    });
    const unchanged = checkAnswer(
      answer({ lines: [on(3, 4)] }),
      thread({ path: "src/limit.ts", line: 3 }),
      since,
      fileNow,
    );
    expect(unchanged.verdict).toBe("unclear");
    expect(unchanged.lines).toEqual([]);
    const around = checkAnswer(
      answer({ lines: [on(1, 3)] }),
      thread({ path: "src/limit.ts", line: 3 }),
      since,
      fileNow,
    );
    expect(around).toMatchObject({ verdict: "addressed", lines: [on(2, 2)] });
    // Not addressed rests on the hunk's whole range, the thread's own code included.
    const notAddressed = checkAnswer(
      answer({ verdict: "not-addressed", lines: [on(3, 4)] }),
      thread({ path: "src/limit.ts", line: 3 }),
      since,
      fileNow,
    );
    expect(notAddressed).toMatchObject({ lines: [on(3, 4)], problems: [] });
  });

  it("keeps the thread's own lines on a seen hunk, for a verdict that says nothing changed", () => {
    const own = { path: "src/charge.ts", side: "new" as const, startLine: 23, line: 23 };
    const checked = checkAnswer(
      answer({ verdict: "not-addressed", lines: [own] }),
      thread({ line: 23 }),
      delta(),
      NOW,
    );
    expect(checked).toMatchObject({ verdict: "not-addressed", lines: [own], problems: [] });
    expect(checkAnswer(answer({ lines: [own] }), thread({ line: 23 }), delta(), NOW).verdict).toBe(
      "unclear",
    );
  });

  it("makes an addressed with no line left unclear", () => {
    const outside = { path: "src/charge.ts", side: "new" as const, startLine: 23, line: 23 };
    const checked = checkAnswer(answer({ lines: [outside] }), thread(), delta(), NOW);
    expect(checked.verdict).toBe("unclear");
    expect(checked.lines).toEqual([]);
    expect(checked.problems).toEqual([
      "Dropped src/charge.ts:23 (new): outside the lines the changes since the last review added or removed",
      "Addressed with no line in the changes since the last review: made unclear",
    ]);
  });

  it("makes an addressed that cites nothing unclear", () => {
    expect(checkAnswer(answer({ lines: [] }), thread(), delta(), NOW).verdict).toBe("unclear");
  });

  it("leaves an explained with no line as it is", () => {
    const checked = checkAnswer(
      answer({ verdict: "explained", lines: [] }),
      thread(),
      delta(),
      NOW,
    );
    expect(checked).toMatchObject({ verdict: "explained", problems: [] });
  });

  it("rests an addressed on a deleted file's base lines", () => {
    const then = parse(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
 a
-b
+c
`);
    const now = parse(`diff --git a/src/a.ts b/src/a.ts
deleted file mode 100644
--- a/src/a.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
`);
    const since = sinceLastReview(LAST_REVIEW, then, now);
    if (since === null) throw new Error("No delta");
    const base = { path: "src/a.ts", side: "old" as const, startLine: 1, line: 2 };
    const checked = checkAnswer(
      answer({ lines: [base] }),
      thread({ path: "src/a.ts", line: null }),
      since,
      now,
    );
    expect(checked).toMatchObject({ verdict: "addressed", lines: [base], problems: [] });
  });

  it("keeps a renamed file's base lines under either name", () => {
    const renamed = parse(`diff --git a/old.ts b/new.ts
similarity index 80%
rename from old.ts
rename to new.ts
--- a/old.ts
+++ b/new.ts
@@ -4,3 +4,3 @@
 a
-b
+c
 d
`);
    const hunkId = renamed[0]?.hunks[0]?.id ?? charge.id;
    const since: SinceLastReview = {
      lastReview: LAST_REVIEW,
      hunks: [{ hunkId, class: "new", interdiff: null }],
      gone: [],
    };
    const lines = [
      { path: "old.ts", side: "old" as const, startLine: 5, line: 5 },
      { path: "new.ts", side: "old" as const, startLine: 5, line: 5 },
    ];
    const checked = checkAnswer(answer({ lines }), thread(), since, renamed);
    expect(checked.lines).toEqual(lines);
  });
});

describe("a fix that puts the base's code back", () => {
  const BASE = "export function charge(amount) {\n  return pay(amount);\n}\n";
  /** The PR doubled the charge; the push put the base's line back, so the PR has no hunk there. */
  const doubled = parse(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -1,3 +1,3 @@
 export function charge(amount) {
-  return pay(amount);
+  return pay(amount * 2);
 }
`);
  const restored = parse(`diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,1 +1,2 @@
 a
+b
`);
  const since = () => {
    const found = sinceLastReview(LAST_REVIEW, doubled, restored);
    if (found === null) throw new Error("No delta");
    return found;
  };
  const gone = () => {
    const [hunk] = since().gone;
    if (hunk === undefined) throw new Error("Nothing gone");
    return goneSince(hunk, undefined, BASE);
  };
  const onCharge = (startLine: number, line: number) => ({
    path: "src/charge.ts",
    side: "new" as const,
    startLine,
    line,
  });

  it("reads the gone hunk against the head: what the reviewer saw, and the base's line back", () => {
    expect(gone().lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ["context", 1, 1, "export function charge(amount) {"],
      ["del", 2, null, "  return pay(amount * 2);"],
      ["add", null, 2, "  return pay(amount);"],
      ["context", 3, 3, "}"],
    ]);
  });

  it("finds the head's lines past the PR's hunks above them", () => {
    const [hunk] = since().gone;
    if (hunk === undefined) throw new Error("Nothing gone");
    const above = parse(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -0,0 +1,2 @@
+import { pay } from "./pay";
+
`)[0];
    const read = goneSince(hunk, above, `import { pay } from "./pay";\n\n${BASE}`);
    expect(read.lines.find((line) => line.kind === "add")).toMatchObject({
      newLine: 4,
      text: "  return pay(amount);",
    });
  });

  it("is all the reviewer saw when the file isn't at the head", () => {
    expect(new Set(goneSince(gone().hunk, undefined, null).lines.map((line) => line.kind))).toEqual(
      new Set(["del"]),
    );
  });

  it("keeps an addressed on the restored line, marked with its gone hunk", () => {
    const answer: FixAnswer = {
      verdict: "addressed",
      reason: "The charge isn't doubled any more.",
      lines: [onCharge(1, 3)],
    };
    const checked = checkAnswer(answer, thread({ line: null, outdated: true }), since(), restored, [
      gone(),
    ]);
    expect(checked.verdict).toBe("addressed");
    expect(checked.lines).toEqual([{ ...onCharge(2, 2), gone: gone().hunk.id }]);
    // Without the gone hunk, nothing there counts: the restore is invisible.
    expect(
      checkAnswer(answer, thread({ line: null, outdated: true }), since(), restored).verdict,
    ).toBe("unclear");
  });

  it("lets a verdict that says nothing changed rest on the gone hunk's head lines", () => {
    const checked = checkAnswer(
      { verdict: "not-addressed", reason: "Still doubled.", lines: [onCharge(1, 3)] },
      thread({ line: null, outdated: true }),
      since(),
      restored,
      [gone()],
    );
    expect(checked.lines).toEqual([{ ...onCharge(1, 3), gone: gone().hunk.id }]);
  });

  it("splits a range where it passes from the PR's own hunk to a gone hunk's lines", () => {
    const pushedDown = parse(`diff --git a/src/charge.ts b/src/charge.ts
--- a/src/charge.ts
+++ b/src/charge.ts
@@ -0,0 +1,5 @@
+a
+b
+c
+d
+e
`)[0];
    const below = goneSince(gone().hunk, pushedDown, `a\nb\nc\nd\ne\n${BASE}`);
    const checked = checkAnswer(
      { verdict: "not-addressed", reason: "Still doubled.", lines: [onCharge(4, 7)] },
      thread({ line: null, outdated: true }),
      { ...since(), hunks: [{ hunkId: charge.id, class: "new", interdiff: null }] },
      NOW,
      [below],
    );
    expect(checked.lines).toEqual([onCharge(4, 5), { ...onCharge(6, 7), gone: below.hunk.id }]);
  });
});

describe("the lines an outdated thread was written on", () => {
  const WRITTEN = "c".repeat(40);
  const outdated = (changes: Partial<ReviewThread> = {}): ReviewThread => {
    const base = thread({ line: null, outdated: true, originalLine: 3 });
    return {
      ...base,
      comments: base.comments.map((comment) => ({ ...comment, originalCommit: WRITTEN })),
      ...changes,
    };
  };
  const CONTENT = "one\ntwo\nthree\nfour\n";

  it("are its original line, at its first comment's commit", () => {
    expect(writtenAt(outdated())).toEqual({ sha: WRITTEN, start: 3, end: 3 });
    expect(writtenLines(outdated(), CONTENT)).toEqual(["three"]);
  });

  it("are the whole range a multi-line thread was written on", () => {
    const ranged = outdated({ originalStartLine: 2 });
    expect(writtenAt(ranged)).toEqual({ sha: WRITTEN, start: 2, end: 3 });
    expect(writtenLines(ranged, CONTENT)).toEqual(["two", "three"]);
  });

  it("are none where the host keeps no commit, on the base's side, or past the file's end", () => {
    expect(writtenAt(thread({ line: null }))).toBeNull();
    expect(writtenLines(outdated({ side: "old" }), CONTENT)).toBeNull();
    expect(writtenLines(outdated({ originalLine: 9 }), CONTENT)).toBeNull();
    expect(writtenLines(outdated(), null)).toBeNull();
  });
});

describe("linesThen", () => {
  it("is the lines the reviewer saw on a changed hunk, with those removed beside them", () => {
    // Head line 3 is "log(amount)", which the last review had at line 2.
    expect(linesThen(thread(), delta(), NOW)).toEqual(["  log(amount);"]);
    // Head line 2 is the new check: nothing the reviewer saw is on it.
    expect(linesThen(thread({ line: 2 }), delta(), NOW)).toBeNull();
    expect(linesThen(thread({ startLine: 1, line: 3 }), delta(), NOW)).toEqual([
      "export function charge(amount) {",
      "  log(amount);",
    ]);
  });

  it("is the lines as they are on a seen hunk", () => {
    expect(linesThen(thread({ line: 23 }), delta(), NOW)).toEqual(["  audit(amount);"]);
  });

  it("can't be told on a new hunk, or for a thread the diff no longer places", () => {
    const onTest = thread({ path: "src/charge.test.ts", line: 2 });
    expect(linesThen(onTest, delta(), NOW)).toBeNull();
    expect(linesThen(thread({ line: null }), delta(), NOW)).toBeNull();
    expect(linesThen(thread({ path: "src/none.ts" }), delta(), NOW)).toBeNull();
  });

  it("takes the removed lines a changed hunk's interdiff puts beside the thread's", () => {
    const since: SinceLastReview = {
      ...delta(),
      hunks: delta().hunks.map((hunk) =>
        hunk.hunkId === charge.id
          ? {
              ...hunk,
              interdiff: [
                { kind: "del", oldLine: 2, newLine: null, text: "  old();", noNewlineAtEnd: false },
                {
                  kind: "add",
                  oldLine: null,
                  newLine: 3,
                  text: "  log(amount);",
                  noNewlineAtEnd: false,
                },
                {
                  kind: "del",
                  oldLine: 3,
                  newLine: null,
                  text: "  gone();",
                  noNewlineAtEnd: false,
                },
              ],
            }
          : hunk,
      ),
    };
    expect(linesThen(thread(), since, NOW)).toEqual(["  old();", "  gone();"]);
  });

  it("is the base's lines for a thread on a removed line", () => {
    const base = parse(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,2 @@
 one
-two
 three
`);
    const removed = thread({ path: "a.ts", side: "old", line: 2 });
    expect(linesThen(removed, { lastReview: LAST_REVIEW, hunks: [], gone: [] }, base)).toEqual([
      "two",
    ]);
  });
});

describe("threadsToCheck", () => {
  it("is the reviewer's threads started no later than their last review", () => {
    const mine = thread();
    const later = thread({
      id: "T2",
      comments: [{ ...(mine.comments[0] ?? never()), createdAt: "2026-12-11T10:00:00Z" }],
    });
    const theirs = thread({
      id: "T3",
      comments: [
        {
          ...(mine.comments[0] ?? never()),
          author: { id: "u2", name: "Author" },
        },
      ],
    });
    expect(threadsToCheck([mine, later, theirs], "u1", LAST_REVIEW.at)).toEqual([mine]);
    expect(threadsToCheck([mine], null, LAST_REVIEW.at)).toEqual([]);
  });
});

function never(): never {
  throw new Error("Missing fixture");
}
