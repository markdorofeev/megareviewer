import type { SearchHit } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { CodeSearch, CodeSearchError } from "../ports/index.ts";

/** Code search served from a map of query to hits. */
export class FakeCodeSearch implements CodeSearch {
  /** Every call, in order: "available", or the query searched. */
  readonly calls: string[] = [];
  private readonly hits: ReadonlyMap<string, readonly SearchHit[]>;
  private readonly repositories: readonly string[] | CodeSearchError;
  private readonly otherwise: readonly SearchHit[] | CodeSearchError;

  constructor(
    options: {
      /** Hits by query. */
      readonly hits?: ReadonlyMap<string, readonly SearchHit[]>;
      /** What `available` answers. Default: the repositories the hits are in. */
      readonly repositories?: readonly string[] | CodeSearchError;
      /** What a query the map doesn't have gets. Default: no hits. */
      readonly otherwise?: readonly SearchHit[] | CodeSearchError;
    } = {},
  ) {
    this.hits = options.hits ?? new Map();
    this.repositories = options.repositories ?? [
      ...new Set([...this.hits.values()].flat().map((hit) => hit.repository)),
    ];
    this.otherwise = options.otherwise ?? [];
  }

  /** How many queries were searched. */
  get searches(): number {
    return this.calls.filter((call) => call !== "available").length;
  }

  async available(): Promise<Result<readonly string[], CodeSearchError>> {
    this.calls.push("available");
    return "kind" in this.repositories ? err(this.repositories) : ok(this.repositories);
  }

  async search(query: string): Promise<Result<readonly SearchHit[], CodeSearchError>> {
    this.calls.push(query);
    if (query.trim() === "") return err({ kind: "refused", message: "Query must be nonempty" });
    const hits = this.hits.get(query) ?? this.otherwise;
    return "kind" in hits ? err(hits) : ok(hits);
  }
}
