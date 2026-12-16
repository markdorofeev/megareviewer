import { describe, expect, it } from "vitest";
import { commentKeyOf, type HunkComment } from "../../../../src/domain/review/index.ts";
import { fixtureHunks } from "../../../dev/fixtures/index.ts";
import { unposted, withDrafts } from "./drafts.ts";

const on = (line: number, body: string, rest: Partial<HunkComment> = {}): HunkComment => ({
  hunkId: fixtureHunks.receiptRoute,
  side: "new",
  line,
  body,
  ...rest,
});

describe("withDrafts", () => {
  it("adds the drafts brought beside the ones there", () => {
    expect(withDrafts([on(1, "Here.")], [on(2, "Brought.")])).toEqual([
      on(1, "Here."),
      on(2, "Brought."),
    ]);
  });

  it("puts one after the draft on its line, its suggestion with it, and only once", () => {
    const brought = on(1, "Brought.", { suggestion: ["x"] });
    const both = withDrafts([on(1, "Here.")], [brought]);
    expect(both).toEqual([on(1, "Here.\n\nBrought.\n\n```suggestion\nx\n```")]);
    expect(withDrafts(both, [brought])).toEqual(both);
  });
});

describe("unposted", () => {
  it("keeps what a review didn't post, and nothing that says nothing", () => {
    const [posted, left] = [on(1, "Posted."), on(2, "Left.")];
    expect(unposted([posted, left, on(3, "  ")], { [commentKeyOf(posted)]: "1" })).toEqual([left]);
  });
});
