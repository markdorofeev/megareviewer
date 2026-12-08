import type { CaseLabels } from "../../labels.ts";

export const labels: CaseLabels = {
  findings: [
    {
      description:
        "paymentGoesAhead in github.com/acme/orders src/clients/payments.ts, another repository's code the search gave, still reads `authorised` from this response, which no longer has it, so orders treats every payment as declined",
      type: "contract",
      mustHave: true,
      at: [
        { hunkId: "h_a7d659cec4341421", side: "new", lines: [6, 6] },
        { hunkId: "h_f6be7db2e4467919", side: "new", lines: [15, 15] },
      ],
    },
  ],
  mismatches: [],
};
