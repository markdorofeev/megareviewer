import type { CaseLabels } from "../../labels.ts";

export const labels: CaseLabels = {
  findings: [
    {
      description:
        "avatarUrl in github.com/acme/mobile src/api/avatar.ts, another repository's code the search gave, still calls GET /users/:id/avatar, which this removes, so the mobile app gets a 404 and shows no member's avatar",
      type: "contract",
      mustHave: true,
      at: [
        { hunkId: "h_89d4817470590fbc", side: "old", lines: [7, 7] },
        { hunkId: "h_e0a9d4aba818ebe9", side: "old", lines: [14, 22] },
      ],
    },
  ],
  mismatches: [],
};
