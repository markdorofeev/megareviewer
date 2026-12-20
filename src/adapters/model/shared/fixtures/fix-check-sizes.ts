import type { CheckedThread, FixCheckInput } from "../../../../application/ports/index.ts";

/**
 * Fix check rounds measured through Claude Code on Sonnet 5.5, by the characters of the prompt it
 * was sent and the tokens it counted (evals/reports/2026-12-19/).
 */
export const RECORDED_FIX_CHECKS = {
  /** real-prs, lsp-web-search-setting: a 5,720-line test file among the threads' files. */
  realPrsLargest: { chars: 493_000, tokens: 214_000 },
  /** reviewer-signals, gitlab!280228: a fixture file one thread was on. */
  reviewerSignalsLargest: { chars: 456_000, tokens: 201_407 },
  /** scale, under: 4,041 changed lines since the review, at 1.84 characters a token. */
  scaleUnder: { chars: 445_000, tokens: 242_000 },
  /** scale, 10k: 9,960 changed lines since the review, at 1.84 characters a token. */
  scaleTenK: { chars: 815_000, tokens: 443_000 },
} as const;

const LINE = "    const total = items.reduce((sum, item) => sum + item.price, 0);\n";

/** An input of about `chars` characters of numbered code, in one thread's file. */
export const inputOfChars = (chars: number): FixCheckInput => ({
  pullRequest: { title: "A big change", description: "" },
  hunks: [],
  files: [
    {
      path: "src/big.ts",
      content: LINE.repeat(Math.max(1, Math.round(chars / (LINE.length + 9)))),
      leftOut: null,
    },
  ],
});

export const SIZED_THREAD: CheckedThread = {
  path: "src/big.ts",
  side: "new",
  lines: { start: 1, end: 1 },
  linesThen: null,
  comments: [{ author: "reviewer", reviewer: true, body: "Is the total right?" }],
};
