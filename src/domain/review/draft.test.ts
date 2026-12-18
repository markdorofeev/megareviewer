import { describe, expect, it } from "vitest";
import { type FileChange, parseUnifiedDiff } from "../diff/index.ts";
import { carryDrafts, type HunkComment } from "./index.ts";

const lines = [" function total(items) {", "-  return 0;", "+  return sum(items);", " }"];

const diffOf = (path: string, oldPath = path): FileChange[] => {
  const renamed =
    oldPath === path
      ? ["index 1111111..2222222 100644"]
      : ["similarity index 90%", `rename from ${oldPath}`, `rename to ${path}`];
  const result = parseUnifiedDiff(
    [
      `diff --git a/${oldPath} b/${path}`,
      ...renamed,
      `--- a/${oldPath}`,
      `+++ b/${path}`,
      "@@ -10,3 +10,3 @@",
      ...lines,
      "",
    ].join("\n"),
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe("carryDrafts", () => {
  it("carries a draft back to a file's name when its rename was reverted", () => {
    const renamed = diffOf("b.ts", "a.ts");
    const reverted = diffOf("a.ts");
    const hunkId = renamed[0]?.hunks[0]?.id;
    if (hunkId === undefined) throw new Error("no hunk");
    const draft: HunkComment = { hunkId, side: "new", line: 11, body: "Sum the tax too." };
    expect(carryDrafts([draft], renamed, reverted)).toEqual({
      hunkComments: [{ ...draft, hunkId: reverted[0]?.hunks[0]?.id }],
      displaced: [],
    });
  });
});
