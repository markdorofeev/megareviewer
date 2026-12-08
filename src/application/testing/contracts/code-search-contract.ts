import { describe, expect, it } from "vitest";
import type { SearchHit } from "../../../domain/review/index.ts";
import type { CodeSearch } from "../../ports/index.ts";

export interface CodeSearchContractSetup {
  readonly search: () => CodeSearch;
  /** What `available` answers. */
  readonly repositories: readonly string[];
  /** A query, and the place of its first hit. */
  readonly query: string;
  readonly first: Omit<SearchHit, "text">;
}

const signal = () => new AbortController().signal;

export const describeCodeSearchContract = (name: string, setup: CodeSearchContractSetup): void => {
  describe(`CodeSearch contract: ${name}`, () => {
    it("lists the repositories it can search", async () => {
      expect(await setup.search().available(signal())).toEqual({
        ok: true,
        value: setup.repositories,
      });
    });

    it("answers a query with hits in its own order, each with its place and text", async () => {
      const searched = await setup.search().search(setup.query, signal());
      if (!searched.ok) throw new Error(searched.error.message);
      const [first] = searched.value;
      expect(first).toMatchObject(setup.first);
      expect(first?.text.length).toBeGreaterThan(0);
      for (const hit of searched.value) expect(hit.toLine).toBeGreaterThanOrEqual(hit.fromLine);
    });

    it("refuses an empty query as a typed failure", async () => {
      const searched = await setup.search().search("", signal());
      expect(searched.ok).toBe(false);
      if (!searched.ok) expect(searched.error.kind).toBe("refused");
    });
  });
};
