import { describe, expect, it } from "vitest";
import { HunkId } from "../diff/index.ts";
import { knownHunkId, nearHunkId, validateHunkReferences } from "./index.ts";

const h = (n: number): HunkId => HunkId.parse(`h_${n.toString(16).padStart(16, "0")}`);

describe("validateHunkReferences", () => {
  const known = new Set([h(1), h(2)]);

  it.each([
    [[], []],
    [[h(1), h(2)], []],
    [[h(3)], [h(3)]],
    [
      [h(3), h(1), h(4), h(3)],
      [h(3), h(4)],
    ],
    [
      ["h_1", "not a hunk", "h_1"],
      ["h_1", "not a hunk"],
    ],
  ])("returns the unknown IDs of %j", (referenced, unknown) => {
    expect(validateHunkReferences(known, referenced)).toEqual(unknown);
  });
});

describe("knownHunkId", () => {
  const known = new Set([h(1)]);

  it("is the analysis's ID for one of its hunks, and null for anything else", () => {
    expect(knownHunkId(h(1), known)).toBe(h(1));
    expect(knownHunkId(h(2), known)).toBeNull();
    expect(knownHunkId("h_00000000000000001", known)).toBeNull();
  });
});

describe("nearHunkId", () => {
  const a = HunkId.parse("h_3f9a0c1d2e4b5a67");
  const b = HunkId.parse("h_88c1d0e2f3a4b5c6");
  const known = [a, b];

  it.each([
    ["a digit changed", "h_3f9a0c1d2e4b5a68"],
    ["a digit left out", "h_3f9a0c1d2e4b5a6"],
    ["a digit added", "h_3f9a0c1d2e4b5a677"],
    ["two digits swapped", "h_3f9a0c1d2e4b5a76"],
    ["the prefix's underscore missing", "h3f9a0c1d2e4b5a67"],
  ])("reads %s as the one hunk it nearly names", (_, id) => {
    expect(nearHunkId(id, known)).toBe(a);
  });

  it("is null more than two edits away", () => {
    expect(nearHunkId("h_3f9a0c1d2e4b5000", known)).toBeNull();
    expect(nearHunkId("h_3f9a0c1d", known)).toBeNull();
    expect(nearHunkId("", known)).toBeNull();
  });

  it("is null when two hunks are near, even if only one fits", () => {
    const twin = HunkId.parse("h_3f9a0c1d2e4b5a67-2");
    expect(nearHunkId("h_3f9a0c1d2e4b5a67-3", [a, twin])).toBeNull();
    expect(nearHunkId("h_3f9a0c1d2e4b5a67-3", [a, twin], (id) => id === twin)).toBeNull();
  });

  it("is null when the one near hunk doesn't fit", () => {
    expect(nearHunkId("h_3f9a0c1d2e4b5a68", known, (id) => id === b)).toBeNull();
    expect(nearHunkId("h_3f9a0c1d2e4b5a68", known, (id) => id === a)).toBe(a);
  });

  it("isn't asked about an ID that is one of the hunks", () => {
    expect(nearHunkId(a, known)).toBe(a);
  });
});
