// The heads of the scale eval's sizes, chosen with probe.ts: changed lines are REVIEWED..head's,
// the chars are what `fitFixCheckInput` counts, the threads' six files included (~56k chars).

export const SIZE_HEADS: Readonly<Record<string, string>> = {
  /** 1,142 changed lines, 176k chars. */
  "1k": "c43c53fb564849874e93f5dfaea1956713c8b3d7",
  /** 2,924 changed lines, 314k chars. */
  "3k": "eac430031342ed787c25776ede3485eef5366a8d",
  /** 4,041 changed lines, 433k chars: the largest head on main that fits the 480k budget whole. */
  under: "23c6d5a4",
  /** 5,140 changed lines, 501k chars: the next head; the budget leaves src/context.ts out. */
  over: "3a5248fa",
  /** 5,984 changed lines: the changes alone, 528k chars, pass the budget, so nothing is checked. */
  "changes-over": "3e5a6e8b",
  /** 9,960 changed lines, 810k chars: past the budget; measured with a larger one. */
  "10k": "9ae98c9416dabf6ee3ca0f9d279df0310ce9fcb4",
};
