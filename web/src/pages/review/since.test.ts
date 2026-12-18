import { describe, expect, it } from "vitest";
import { PartId } from "../../../../src/domain/diff/index.ts";
import type { SinceLastReview } from "../../../../src/domain/review/index.ts";
import { fixtureAnalysisView, fixtureHunks, fixtureThreads } from "../../../dev/fixtures/index.ts";
import { mapFiles, partIndex } from "./model.ts";
import {
  firstWords,
  groupCounts,
  keepPlace,
  sinceCount,
  sinceHunks,
  viewGroups,
  viewOfSearch,
  viewUrl,
  yourThreads,
} from "./since.ts";

const [a, b, c, d] = ["a", "b", "c", "d"].map((hex) => PartId.parse(`h_${hex.repeat(16)}`));

describe("the view in the address", () => {
  it("reads since from ?view=since and all from anything else", () => {
    expect(viewOfSearch("?view=since")).toBe("since");
    expect(viewOfSearch("?view=code")).toBe("all");
    expect(viewOfSearch("")).toBe("all");
  });

  it("writes since or code, keeping the rest of the query", () => {
    const location = { pathname: "/review/a_1", search: "?x=1&view=code" };
    expect(viewUrl(location, "since")).toBe("/review/a_1?x=1&view=since");
    expect(viewUrl({ ...location, search: "?view=since" }, "all")).toBe("/review/a_1?view=code");
  });
});

describe("the hunks Since your review shows", () => {
  const { analysis } = fixtureAnalysisView;
  const index = partIndex(analysis);
  const files = mapFiles(analysis, index);
  const changed = fixtureHunks.receiptFormatting;
  const delta: SinceLastReview = {
    lastReview: { headSha: "e".repeat(40), at: "2026-10-20T10:00:00.000Z", source: "host" },
    hunks: analysis.files.flatMap((file) =>
      file.hunks.map((hunk) => ({
        hunkId: hunk.id,
        class: hunk.id === changed ? ("changed" as const) : ("seen" as const),
        interdiff: null,
      })),
    ),
    gone: [],
  };

  it("counts the changed and new ones, and shows them and the seen ones kept", () => {
    expect(sinceCount(delta)).toBe(1);
    expect([...sinceHunks(delta)]).toEqual([changed]);
    const kept = fixtureHunks.receiptRoute;
    expect([...sinceHunks(delta, new Set([kept]))].sort()).toEqual([changed, kept].sort());
  });

  it("keeps a file's shown parts and counts their lines only", () => {
    const groups = viewGroups(files, new Set([changed]), index);
    expect(groups.map((group) => group.file.path)).toEqual(["src/services/receipts.ts"]);
    const [group] = groups;
    if (group === undefined) throw new Error("no group");
    expect(group.partIds.every((id) => index.parts.get(id)?.hunk.id === changed)).toBe(true);
    const hunk = group.file.hunks.find((one) => one.id === changed);
    expect(groupCounts(group, index)).toEqual({
      additions: hunk?.lines.filter((line) => line.kind === "add").length,
      deletions: hunk?.lines.filter((line) => line.kind === "del").length,
    });
    expect(viewGroups(files, new Set(), index)).toEqual([]);
  });
});

describe("keepPlace", () => {
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new Error("no IDs");
  }
  const reading = [a, b, c, d];

  it("stays on a part the other view shows", () => {
    expect(keepPlace(b, reading, new Set([b, d]))).toBe(b);
  });

  it("goes to the nearest after it, else the nearest before", () => {
    expect(keepPlace(b, reading, new Set([a, d]))).toBe(d);
    expect(keepPlace(c, reading, new Set([a, b]))).toBe(b);
  });

  it("has none without a current part, or when the view shows nothing", () => {
    expect(keepPlace(null, reading, new Set([a]))).toBeNull();
    expect(keepPlace(b, reading, new Set())).toBeNull();
  });
});

describe("your threads", () => {
  const { threads } = fixtureThreads;

  it("are the ones you started before the last review, unresolved first", () => {
    const yours = yourThreads(threads, "lee-park", "2026-10-20T09:06:00Z");
    expect(yours.map((thread) => thread.id)).toEqual(["PRRT_tax", "PRRT_attempts", "PRRT_earlier"]);
    expect(yourThreads(threads, "lee-park", "2026-10-21T00:00:00Z").at(-1)?.id).toBe("PRRT_money");
    expect(yourThreads(threads, null, "2026-10-21T00:00:00Z")).toEqual([]);
  });

  it("show their first words without Markdown's marks or code blocks", () => {
    const attempts = threads.find((thread) => thread.id === "PRRT_attempts");
    if (attempts === undefined) throw new Error("no thread");
    expect(firstWords(attempts)).toBe("Name says what it counts.");
    const tax = threads.find((thread) => thread.id === "PRRT_tax");
    if (tax === undefined) throw new Error("no thread");
    expect(firstWords(tax, 4)).toBe("This retries with no…");
  });
});
