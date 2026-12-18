import { describe, expect, it } from "vitest";
import { carryPlace, type DiffPlace, type FileChange, parseUnifiedDiff, textAt } from "./index.ts";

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

const on = (line: number, rest: Partial<DiffPlace> = {}): DiffPlace => ({
  path: "a.ts",
  side: "new",
  line,
  ...rest,
});

const total = [" function total(items) {", "-  return 0;", "+  return sum(items);", " }"];
const from = parse(fileDiff("a.ts", [{ old: 10, new: 10, lines: total }]));
const hunkIdOfOnly = (files: readonly FileChange[]) => files[0]?.hunks[0]?.id;

describe("carryPlace", () => {
  it("keeps a place in a hunk both diffs have", () => {
    const to = parse(
      fileDiff("a.ts", [
        { old: 10, new: 10, lines: total },
        { old: 40, new: 40, lines: ["-x", "+y"] },
      ]),
    );
    expect(carryPlace(on(11), from, to)).toEqual({ ...on(11), hunkId: hunkIdOfOnly(to) });
  });

  it("follows lines that moved down, on either side", () => {
    const to = parse(fileDiff("a.ts", [{ old: 12, new: 15, lines: total }]));
    const hunkId = hunkIdOfOnly(to);
    expect(carryPlace(on(11), from, to)).toEqual({ ...on(16), hunkId });
    expect(carryPlace(on(11, { side: "old" }), from, to)).toEqual({
      ...on(13, { side: "old" }),
      hunkId,
    });
    expect(carryPlace(on(12, { startLine: 10 }), from, to)).toEqual({
      ...on(17, { startLine: 15 }),
      hunkId,
    });
  });

  it("follows a file renamed since, by its name then or on the base", () => {
    const moved = { old: 10, new: 12, lines: total };
    const renamed = parse(fileDiff("b.ts", [moved], "a.ts"));
    expect(carryPlace(on(11), from, renamed)).toMatchObject({ path: "b.ts", line: 13 });
    const again = parse(fileDiff("c.ts", [moved], "a.ts"));
    expect(carryPlace(on(13, { path: "b.ts" }), renamed, again)).toMatchObject({
      path: "c.ts",
      line: 13,
    });
  });

  it("follows a file back to its name before a rename", () => {
    const renamed = parse(fileDiff("b.ts", [{ old: 10, new: 12, lines: total }], "a.ts"));
    expect(carryPlace(on(13, { path: "b.ts" }), renamed, from)).toMatchObject({
      path: "a.ts",
      line: 11,
    });
  });

  it("has no place for lines that changed, any of a range's included", () => {
    const changed = total.map((line) => line.replace("sum(items)", "sum(items, tax)"));
    const to = parse(fileDiff("a.ts", [{ old: 10, new: 10, lines: changed }]));
    expect(carryPlace(on(11), from, to)).toBeNull();
    expect(carryPlace(on(12, { startLine: 11 }), from, to)).toBeNull();
    expect(carryPlace(on(10), from, to)).toMatchObject({ line: 10 });
  });

  it("has no place in a file the pull request no longer changes, or one it never showed", () => {
    expect(carryPlace(on(11), from, parse(fileDiff("z.ts", [])))).toBeNull();
    expect(carryPlace(on(99), from, from)).toBeNull();
    expect(carryPlace(on(11, { path: "z.ts" }), from, from)).toBeNull();
  });

  it("tells repeated lines apart by the lines around them", () => {
    const guard = ["+  if (!user) {", "+    return null;", "+  }"];
    const lines = ["+const first = () => {", ...guard, "+};", "+const second = () => {", ...guard];
    const before = parse(fileDiff("a.ts", [{ old: 0, new: 1, lines }]));
    const to = parse(fileDiff("a.ts", [{ old: 0, new: 1, lines: ["+// New.", ...lines] }]));
    expect(carryPlace(on(3), before, to)).toMatchObject({ line: 4 });
    expect(carryPlace(on(8), before, to)).toMatchObject({ line: 9 });
  });

  it("doesn't guess between places that look the same", () => {
    const once = ["+  log(user);", "+  save(user);"];
    const before = parse(fileDiff("a.ts", [{ old: 0, new: 1, lines: once }]));
    const twice = parse(
      fileDiff("a.ts", [
        { old: 5, new: 5, lines: once },
        { old: 50, new: 52, lines: once },
      ]),
    );
    expect(carryPlace(on(1), before, twice)).toBeNull();
    // One of the two went, and nothing says which.
    const one = parse(fileDiff("a.ts", [{ old: 5, new: 9, lines: once }]));
    expect(carryPlace(on(5), twice, one)).toBeNull();
  });

  it("doesn't take another brace for the one commented on", () => {
    const to = parse(fileDiff("a.ts", [{ old: 60, new: 60, lines: ["-old()", "+other()", " }"] }]));
    expect(carryPlace(on(12), from, to)).toBeNull();
  });
});

describe("textAt", () => {
  it("reads the lines a place covers on its side", () => {
    expect(textAt(on(11), from)).toEqual(["  return sum(items);"]);
    expect(textAt(on(11, { side: "old" }), from)).toEqual(["  return 0;"]);
    expect(textAt(on(11, { startLine: 10 }), from)).toEqual([
      "function total(items) {",
      "  return sum(items);",
    ]);
  });

  it("has nothing for lines the diff doesn't show", () => {
    expect(textAt(on(99), from)).toBeNull();
    expect(textAt(on(11, { path: "z.ts" }), from)).toBeNull();
  });
});
