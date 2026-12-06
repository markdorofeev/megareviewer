import type { CaseLabels } from "../../labels.ts";
import { FIX } from "../payments-history.ts";

export const labels: CaseLabels = {
  findings: [
    {
      description:
        "chargeOrder no longer reuses an order's earlier charge, so a checkout retried after a gateway timeout charges the customer again: the read it drops is the fix for PAY-41",
      type: "logic",
      mustHave: true,
      at: [
        { hunkId: "h_fe97224e4a8d42ac", side: "old", lines: [10, 11] },
        { hunkId: "h_fe97224e4a8d42ac", side: "new", lines: [9, 12] },
      ],
      cites: [FIX],
    },
  ],
  mismatches: [],
};
