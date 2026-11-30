import { describe, expect, it } from "vitest";
import { HunkId } from "../diff/index.ts";
import { type IntentDraft, intentOf, mendMismatchHunks } from "./index.ts";

const a = HunkId.parse("h_3f9a0c1d2e4b5a67");
const b = HunkId.parse("h_88c1d0e2f3a4b5c6");
const known = new Set([a, b]);

const intent = (...hunkIds: string[]): IntentDraft => ({
  stated: null,
  inferred: { summary: "Adds receipts.", behaviorChanges: [] },
  mismatches: [{ kind: "unrequested", description: "Caches receipts", hunkIds }],
});

describe("mendMismatchHunks", () => {
  it("reads a near miss as the one hunk it nearly names, and leaves the rest", () => {
    const { intent: mended, mended: notes } = mendMismatchHunks(
      intent(a, "h_88c1d0e2f3a4b5c", "h_ffffffffffffffff"),
      known,
    );
    expect(mended.mismatches[0]?.hunkIds).toEqual([a, b, "h_ffffffffffffffff"]);
    expect(notes).toEqual([{ mismatch: 0, from: "h_88c1d0e2f3a4b5c", to: b }]);
  });
});

describe("intentOf", () => {
  it("keeps the references that are the analysis's hunks", () => {
    expect(intentOf(intent(a, "h_ffffffffffffffff", "nonsense", b), known).mismatches).toEqual([
      { kind: "unrequested", description: "Caches receipts", hunkIds: [a, b] },
    ]);
  });
});
