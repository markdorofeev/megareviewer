import type { CaseLabels } from "../../labels.ts";

export const labels: CaseLabels = {
  findings: [
    {
      description:
        "exportCustomerOrders logs with console.log and console.error, where every other handler in routes/orders.ts logs through log with the IDs as fields",
      type: "convention",
      mustHave: true,
      at: [{ hunkId: "h_b582cab252baf6e2", side: "new", lines: [24, 27] }],
    },
  ],
  mismatches: [],
};
