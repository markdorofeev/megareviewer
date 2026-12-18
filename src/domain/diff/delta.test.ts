import { describe, expect, it } from "vitest";
import {
  type DeltaClass,
  deltaSince,
  type FileChange,
  interdiff,
  parseUnifiedDiff,
} from "./index.ts";

interface HunkText {
  readonly old: number;
  readonly new: number;
  /** Each line with git's " ", "+" or "-" first. */
  readonly lines: readonly string[];
}

const fileDiff = (path: string, hunks: readonly HunkText[], oldPath = path): string =>
  [
    `diff --git a/${oldPath} b/${path}`,
    ...(oldPath === path
      ? ["index 1111111..2222222 100644"]
      : ["similarity index 90%", `rename from ${oldPath}`, `rename to ${path}`]),
    `--- a/${oldPath}`,
    `+++ b/${path}`,
    ...hunks.flatMap((hunk) => {
      const count = (other: string) => hunk.lines.filter((line) => !line.startsWith(other)).length;
      return [`@@ -${hunk.old},${count("+")} +${hunk.new},${count("-")} @@`, ...hunk.lines];
    }),
    "",
  ].join("\n");

const parse = (...diffs: readonly string[]): FileChange[] => {
  const result = parseUnifiedDiff(diffs.join(""));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const one = (lines: readonly string[], at = 10, path = "a.ts", oldPath = path) =>
  parse(fileDiff(path, [{ old: at, new: at, lines }], oldPath));

/** The classes of the PR's hunks, in diff order. */
const classes = (last: readonly FileChange[], now: readonly FileChange[]): DeltaClass[] =>
  deltaSince(last, now).hunks.map((hunk) => hunk.class);

const total = [
  " function total(items) {",
  "   const tax = rate();",
  "-  return 0;",
  "+  return sum(items);",
  " }",
];

describe("deltaSince", () => {
  it("has every hunk seen and none gone when the diff is the same", () => {
    const last = one(total);
    expect(deltaSince(last, one(total))).toEqual({
      hunks: [{ hunkId: last[0]?.hunks[0]?.id, class: "seen", against: [last[0]?.hunks[0]?.id] }],
      gone: [],
    });
  });

  it("has a hunk the base moved seen: line numbers don't count", () => {
    expect(classes(one(total, 10), one(total, 42))).toEqual(["seen"]);
    const old = parse(fileDiff("a.ts", [{ old: 10, new: 30, lines: total }]));
    expect(classes(one(total), old)).toEqual(["seen"]);
  });

  it("has a hunk seen when the base changed a line near it that isn't next to the change", () => {
    const near = [" // Totals.", ...total];
    const edited = [" // Sums.", ...total];
    expect(classes(one(near), one(edited))).toEqual(["seen"]);
  });

  it("has a hunk with an edited line changed, against the hunk the reviewer saw", () => {
    const last = one(total);
    const edited = total.map((line) => line.replace("sum(items)", "sum(items, tax)"));
    const [hunk] = deltaSince(last, one(edited)).hunks;
    expect(hunk).toMatchObject({ class: "changed", against: [last[0]?.hunks[0]?.id] });
  });

  it("has a whitespace-only edit changed, not seen and not new", () => {
    const added = [" function f() {", "+  return x;", " }"];
    const indented = [" function f() {", "+    return x;", " }"];
    expect(classes(one(added), one(indented))).toEqual(["changed"]);
    const trailing = [" function f() {", "+  return x; ", " }"];
    expect(classes(one(added), one(trailing))).toEqual(["changed"]);
  });

  it("has a hunk with a line added, or one taken out, changed", () => {
    const more = [...total.slice(0, 4), "+  log(items);", ...total.slice(4)];
    expect(classes(one(total), one(more))).toEqual(["changed"]);
    expect(classes(one(more), one(total))).toEqual(["changed"]);
  });

  it("has a hunk with no line the last review shows new", () => {
    const other = [" function other() {", "-  a();", "+  b();", " }"];
    expect(classes(one(total), one(other, 200))).toEqual(["new"]);
    const both = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: total },
        { old: 200, new: 200, lines: other },
      ]),
    );
    expect(classes(one(total), both)).toEqual(["seen", "new"]);
    expect(
      classes(one(total), parse(fileDiff("b.ts", [{ old: 10, new: 10, lines: total }]))),
    ).toEqual(["new"]);
  });

  it("doesn't take a line repeated elsewhere in the file for the one the reviewer saw", () => {
    const inA = [" function a() {", "+  audit(user);", " }"];
    const inB = [" function b() {", "+  audit(user);", " }"];
    const last = one(inA);
    const now = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: inA },
        { old: 40, new: 41, lines: inB },
      ]),
    );
    expect(classes(last, now)).toEqual(["seen", "new"]);
  });

  it("has a change that moved to another place changed, even with the same lines", () => {
    const inA = [" function a() {", "+  audit(user);", " }"];
    const inB = [" function b() {", "+  audit(user);", " }"];
    expect(classes(one(inA), one(inB, 40))).toEqual(["changed"]);
    expect(deltaSince(one(inA), one(inB, 40)).gone).toEqual([]);
  });

  it("has a line the reviewer read as context, now removed, changed", () => {
    const last = one([" function f() {", "   keep();", "+  added();", " }"]);
    const now = one([" function f() {", "-  keep();", "+  added();", " }"]);
    expect(classes(last, now)).toEqual(["changed"]);
  });

  it("has a removed line put back as an added one changed", () => {
    const last = one([" function f() {", "-  gone();", " }"]);
    const now = one([" function f() {", "-  gone();", "+  gone();", " }"]);
    expect(classes(last, now)).toEqual(["changed"]);
  });

  it("has both halves of a hunk split in two changed", () => {
    const joined = [" function f() {", "+  first();", "   a();", "   b();", "+  second();", " }"];
    const split = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: [" function f() {", "+  first();", "   a();"] },
        { old: 30, new: 31, lines: ["   b();", "+  second();", " }"] },
      ]),
    );
    expect(classes(one(joined), split)).toEqual(["changed", "changed"]);
    expect(classes(split, one(joined))).toEqual(["changed"]);
  });

  it("follows a file renamed since, and has a rename with an edit changed", () => {
    expect(classes(one(total), one(total, 10, "b.ts", "a.ts"))).toEqual(["seen"]);
    const edited = total.map((line) => line.replace("sum(items)", "sum(items, tax)"));
    expect(classes(one(total), one(edited, 10, "b.ts", "a.ts"))).toEqual(["changed"]);
  });

  it("doesn't pick between two places of the last review a moved hunk's lines are found in", () => {
    const once = [" x();", "+  log(user);", "+  save(user);", " y();"];
    const last = parse(
      fileDiff("a.ts", [
        { old: 5, new: 5, lines: once },
        { old: 50, new: 52, lines: once },
      ]),
    );
    expect(classes(last, one(once, 5))).toEqual(["seen"]);
    expect(classes(last, one(once, 7))).not.toContain("seen");
  });

  it("has the last review's hunks no line of which is in the PR now gone", () => {
    const other = [" function other() {", "-  a();", "+  b();", " }"];
    const last = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: total },
        { old: 200, new: 200, lines: other },
      ]),
    );
    const delta = deltaSince(last, one(total));
    expect(delta.hunks.map((hunk) => hunk.class)).toEqual(["seen"]);
    expect(delta.gone.map((hunk) => hunk.id)).toEqual([last[0]?.hunks[1]?.id]);
    expect(deltaSince(last, []).gone).toHaveLength(2);
  });

  it("has a hunk the PR now reads against no gone hunk", () => {
    const last = one(total);
    const edited = total.map((line) => line.replace("sum(items)", "sum(items, tax)"));
    expect(deltaSince(last, one(edited)).gone).toEqual([]);
  });

  describe("never answers seen for a hunk with a line the last review didn't show changed", () => {
    const base = [
      " export const total = (items) => {",
      "   const tax = rate();",
      "-  let sum = 0;",
      "-  for (const item of items) sum += item;",
      "+  const sum = items.reduce((a, b) => a + b, 0);",
      "   return sum * tax;",
      " };",
    ];
    const last = one(base);
    const mutations: Record<string, (lines: string[]) => string[]> = {
      "an added line edited": (lines) => lines.map((l) => (l.startsWith("+") ? `${l} // x` : l)),
      "a removed line edited": (lines) =>
        lines.map((l) => (l === "-  let sum = 0;" ? "-  let sum = 1;" : l)),
      "an added line re-indented": (lines) =>
        lines.map((l) => (l.startsWith("+") ? `+ ${l.slice(1)}` : l)),
      "a line added": (lines) => [...lines.slice(0, 5), "+  check(sum);", ...lines.slice(5)],
      "a removed line kept": (lines) =>
        lines.map((l) => (l === "-  let sum = 0;" ? "   let sum = 0;" : l)),
      "a context line removed": (lines) =>
        lines.map((l) => (l === "   return sum * tax;" ? "-  return sum * tax;" : l)),
      "a context line added": (lines) =>
        lines.map((l) => (l === "   const tax = rate();" ? "+  const tax = rate();" : l)),
      "the neighbour above changed": (lines) =>
        lines.map((l) => (l === "   const tax = rate();" ? "   const tax = vat();" : l)),
      "the neighbour below changed": (lines) =>
        lines.map((l) => (l === "   return sum * tax;" ? "   return sum + tax;" : l)),
      "the added and removed lines swapped": (lines) => [
        ...lines.slice(0, 2),
        lines[4] ?? "",
        lines[2] ?? "",
        lines[3] ?? "",
        ...lines.slice(5),
      ],
      "the removed lines reordered": (lines) => [
        ...lines.slice(0, 2),
        lines[3] ?? "",
        lines[2] ?? "",
        ...lines.slice(4),
      ],
      "a removed line dropped": (lines) => lines.filter((l) => l !== "-  let sum = 0;"),
    };
    for (const [name, mutate] of Object.entries(mutations)) {
      it(`with ${name}`, () => {
        const now = one(mutate([...base]), 17);
        expect(classes(last, now)).not.toContain("seen");
      });
    }
  });
});

describe("interdiff", () => {
  it("reads a changed hunk's new side against the new side the reviewer saw", () => {
    const last = one(total);
    const edited = total.map((line) => line.replace("sum(items)", "sum(items, tax)"));
    const now = one(edited, 20);
    const [hunk] = now[0]?.hunks ?? [];
    const [seen] = last[0]?.hunks ?? [];
    if (hunk === undefined || seen === undefined) throw new Error("no hunk");
    expect(
      interdiff(hunk, [seen]).map(({ kind, oldLine, newLine, text }) => [
        kind,
        oldLine,
        newLine,
        text,
      ]),
    ).toEqual([
      ["context", 10, 20, "function total(items) {"],
      ["context", 11, 21, "  const tax = rate();"],
      ["del", 12, null, "  return sum(items);"],
      ["add", null, 22, "  return sum(items, tax);"],
      ["context", 13, 23, "}"],
    ]);
  });

  it("reads against every hunk it carries to, in their order", () => {
    const split = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: [" function f() {", "+  first();", "   a();"] },
        { old: 30, new: 31, lines: ["   b();", "+  second();", " }"] },
      ]),
    );
    const joined = one([
      " function f() {",
      "+  first();",
      "   a();",
      "   b();",
      "+  second();",
      " }",
    ]);
    const [hunk] = joined[0]?.hunks ?? [];
    if (hunk === undefined) throw new Error("no hunk");
    const delta = deltaSince(split, joined);
    expect(delta.hunks[0]?.against).toEqual(split[0]?.hunks.map(({ id }) => id));
    const lines = interdiff(hunk, split[0]?.hunks ?? []);
    expect(lines.filter((line) => line.kind !== "context")).toEqual([]);
  });

  it("shows every line of both sides when they're too many to compare", () => {
    const many = (prefix: string) => Array.from({ length: 2100 }, (_, at) => `+${prefix}${at}`);
    const [a] = one(many("a"), 1)[0]?.hunks ?? [];
    const [b] = one(many("b"), 1)[0]?.hunks ?? [];
    if (a === undefined || b === undefined) throw new Error("no hunk");
    const lines = interdiff(b, [a]);
    expect(lines).toHaveLength(4200);
    expect(lines.filter((line) => line.kind === "del")).toHaveLength(2100);
  });
});

describe("deltaSince on a large file", () => {
  /** One file of 300 hunks, 30 changed lines each, its numbers moved by `shift`. */
  const big = (shift: number, edited: number | null) =>
    parse(
      fileDiff(
        "big.ts",
        Array.from({ length: 300 }, (_, h) => ({
          old: 1 + h * 50,
          new: 1 + h * 50 + shift,
          lines: [
            `   // block ${h}`,
            ...Array.from({ length: 15 }, (_, i) => `-  old${h}_${i}(value);`),
            ...Array.from(
              { length: 15 },
              (_, i) => `+  next${h}_${i}(value${h === edited && i === 0 ? ", x" : ""});`,
            ),
            `   // end ${h}`,
          ],
        })),
      ),
    );

  it("classifies 9,000 changed lines the base moved down within a second", () => {
    const last = big(0, null);
    const now = big(5, 7);
    const started = performance.now();
    const { hunks } = deltaSince(last, now);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(hunks.filter((hunk) => hunk.class === "changed")).toHaveLength(1);
    expect(hunks.filter((hunk) => hunk.class === "seen")).toHaveLength(299);
  });
});
