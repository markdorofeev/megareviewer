import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Intent } from "../../../../src/domain/review/index.ts";
import { VERDICT_STATUS } from "../../lib/status.ts";
import { CommentCard, WARNING } from "../../review/index.ts";
import { IntentPanel } from "./IntentPanel.tsx";

// Amber is a finding's: nothing else on the page takes it, and each of these says its state in words.
const AMBER = /-(review-pending|severity-|finding)/;

const intent: Intent = {
  stated: null,
  inferred: { summary: "Caches the lookup.", behaviorChanges: [] },
  mismatches: [
    { kind: "missing", description: "The ticket asks for eviction.", hunkIds: [] },
    { kind: "unrequested", description: "Renames the client.", hunkIds: [] },
    { kind: "contradicts", description: "Keeps the old timeout.", hunkIds: [] },
  ],
};

describe("states that aren't findings", () => {
  it("draws the intent's missing and unrequested chips neutral, and keeps contradicts red", () => {
    render(
      <IntentPanel
        intent={intent}
        tickets={[]}
        missingTicketKeys={[]}
        onSelectMismatch={() => {}}
      />,
    );
    for (const word of ["Missing", "Unrequested"]) {
      const chip = screen.getByText(word);
      expect(chip.className).not.toMatch(AMBER);
      expect(chip.className).toContain("bg-muted");
    }
    expect(screen.getByText("Contradicts").className).toContain("text-review-changes");
  });

  it("draws a pending verdict as a neutral chip with its glyph and word", () => {
    expect(VERDICT_STATUS.pending.className).not.toMatch(AMBER);
    expect(VERDICT_STATUS.pending.label).toBe("Pending");
    expect(VERDICT_STATUS.pending.glyph).toBe("○");
  });

  it("draws a warning as a neutral strip", () => {
    expect(WARNING).not.toMatch(AMBER);
    expect(WARNING).toContain("bg-muted");
  });

  it("gives a draft's card a neutral bar", () => {
    render(<CommentCard state="draft">Draft · posts when you submit the review</CommentCard>);
    const card = screen.getByText("Draft · posts when you submit the review");
    expect(card.outerHTML).not.toMatch(AMBER);
    expect(card.querySelector("[data-slot=comment-bar]")?.className).toContain(
      "bg-muted-foreground",
    );
  });
});
