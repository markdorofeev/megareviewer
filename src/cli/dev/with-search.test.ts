import { describe, expect, it } from "vitest";
import { FakeAnalysisModel, smallFeatureInput } from "../../application/testing/index.ts";
import { hitsToGive } from "../../domain/review/index.ts";
import { FAKE_QUERIES, fakeCodeSearch, withSearch } from "./with-search.ts";

describe("fake mode's code search", () => {
  it("asks only on a findings pass that can search, and gives what it found", async () => {
    const model = withSearch(new FakeAnalysisModel());
    const off = await model.findings(smallFeatureInput);
    expect(off.ok && off.value.searches).toBeUndefined();
    const asked: (readonly string[])[] = [];
    const on = await model.findings(smallFeatureInput, {
      codeSearch: true,
      search: async (queries) => {
        asked.push(queries);
        return [];
      },
    });
    expect(on.ok).toBe(true);
    expect(asked).toEqual([FAKE_QUERIES]);
  });

  it("serves the first query other services' code beside the shop's own, and fails the second", async () => {
    const search = fakeCodeSearch();
    const found = await search.search(FAKE_QUERIES[0]);
    if (!found.ok) throw new Error(found.error.message);
    expect(
      hitsToGive(found.value, "github.com/acme/shop").hits.map((hit) => hit.repository),
    ).toEqual(["github.com/acme/mobile", "github.com/acme/web"]);
    expect((await search.search(FAKE_QUERIES[1])).ok).toBe(false);
  });
});
