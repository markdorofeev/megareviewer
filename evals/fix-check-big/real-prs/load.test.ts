import { describe, expect, it } from "vitest";
import { placeThread, zeroContextHunks } from "./load.ts";

describe("placing a thread at the head now", () => {
  const hunks = zeroContextHunks(
    [
      "@@ -3,0 +4,2 @@",
      "+a",
      "+b",
      "@@ -10,2 +12 @@",
      "-c",
      "-d",
      "+e",
      "@@ -20 +21,0 @@",
      "-f",
    ].join("\n"),
  );

  it("reads the headers, a missing count being one", () => {
    expect(hunks).toEqual([
      { oldStart: 3, oldLines: 0, newStart: 4, newLines: 2 },
      { oldStart: 10, oldLines: 2, newStart: 12, newLines: 1 },
      { oldStart: 20, oldLines: 1, newStart: 21, newLines: 0 },
    ]);
  });

  it("keeps lines above every change where they were", () => {
    expect(placeThread(hunks, 1, 3)).toEqual({ start: 1, end: 3 });
  });

  it("moves lines by what was added and removed above them", () => {
    expect(placeThread(hunks, 4, 4)).toEqual({ start: 6, end: 6 });
    expect(placeThread(hunks, 15, 16)).toEqual({ start: 16, end: 17 });
    expect(placeThread(hunks, 25, 25)).toEqual({ start: 25, end: 25 });
  });

  it("outdates a thread when the push changed one of its lines", () => {
    expect(placeThread(hunks, 11, 11)).toBeNull();
    expect(placeThread(hunks, 8, 10)).toBeNull();
    expect(placeThread(hunks, 20, 20)).toBeNull();
  });
});
