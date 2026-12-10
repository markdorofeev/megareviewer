# Stage 94: One color for a finding

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end, passing)
**Depends on:** 93
**Owns:** the finding's tokens in `web/src/styles/globals.css` (`severity-*` go, `finding`, `finding-bg` and `finding-foreground` come) and its `--point-wash`; `SEVERITY_STATUS` and `POINT_TONE` in `web/src/lib/status.ts`; every site that reads them: `web/src/review/diff/diff-line.tsx` (the mark and the flag), `web/src/review/tree/file-tree.tsx` (the dot), `web/src/pages/review/PointStepper.tsx`, `PointCard.tsx`, `PointList.tsx`, `ClaudeElement.tsx`, `Understand.tsx`; their tests, the point matrix in `scripts/check-contrast.mjs`, the design-system page; the severity sentences in `docs/design/findings.md`, `docs/architecture/ui-points.md`, `ui-review-page.md`, `ui-layouts.md`, `ui-design-system.md`, and the Severity row of `ENGINEERING.md`

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color).
- `docs/design/findings.md`, the paragraph "Severity takes the colors", and `docs/architecture/ui-points.md`, "The color is the finding's severity's".
- `web/src/lib/status.ts`: `SEVERITY_STATUS`, `POINT_TONE`, `pointTone`.
- `scripts/check-contrast.mjs`, the point matrix.

## Goal

A finding is amber wherever it appears, and its severity is its shape. Finding every finding becomes a search for one color, and red goes back to meaning a removed line.

Today's ladder separates nothing by hue. As distances between token values (OKLab ΔE × 100, normal vision / simulated deuteranopia): blocking against a removed line's red 0 / 0, major against it 6 / 6, blocking against major 6 / 6, major against minor 11 / 1. The shapes ■ ▲ ● already do the work. Amber against a removed line is 14 / 5 in light and 21 / 15 in dark; against indigo 34 / 33.

## Decisions

This stage writes them into `docs/design/findings.md` and `docs/architecture/ui-points.md`, with the alternatives.

- **One amber.** `--finding` is `#9A6700`, dark `#FBBF24`, the value `severity-minor` had; `--finding-bg` is the tint `review-pending-bg` had; `--finding-foreground` is the text on a filled amber, white in light (4.9:1) and the background color in dark (9.9:1). `severity-blocker`, `severity-major`, `severity-major-bg`, `severity-minor`, `severity-nit` and `severity-info` are deleted, and so are `review-pending` and `review-pending-bg`.
- **Severity is the shape, and blocking is filled.** ■ blocking, ▲ major, ● minor, each with its word, as today. A blocking finding's severity is a filled amber chip, "■ Blocking", wherever its word is shown; major and minor are the glyph and the word in amber on the surface. On the card, the bar is amber for all three.
- **A single finding is marked with its severity's glyph, not the bug.** The flag on a line's number and a finding's row in a list take ■ ▲ ●. The bug stays where it stands for findings as a group. With one hue, the glyph is the only thing left that says the severity at a glance.
- **In the color-blind diff a finding is ink.** No warm hue stays apart from that palette's orange removed lines: amber is 6 from it and 3 under deuteranopia, where the foreground color is 34 / 35 in light and 16 / 15 in dark. Both `[data-diff-palette="cb"]` blocks set `--finding` to the foreground, `--finding-bg` to `muted` and `--finding-foreground` to the background, as hex values, since the contrast script reads nothing else.
- **Amber on a code row is never text.** On the added and removed row tints amber is 4.3 to 4.4:1 in light: enough for a glyph or a bar (3:1), not for a word. The mark's number is on `finding-bg`, where today's pair passes.
- **A mismatch no finding names stays grey,** and the tree's dot, which never said the severity, is the finding's amber.
- **The three-hue ladder with red, orange and amber made exclusive was the alternative:** it keeps red for blocking and leaves a blocking finding on a removed line red on red, told apart by shape alone.

## Definition of done

- [x] No `severity-` token or class is left in `web/src`, `scripts/` or the docs' examples (`ENGINEERING.md`'s "Tokens only" names `text-severity-major`).
- [x] The point matrix in `scripts/check-contrast.mjs` is one finding row and the mismatch row, on the same surfaces as today, plus the filled chip's text on `finding`, in all four themes.
- [x] Unit tests: the three severities give the same color class and three glyphs; blocking's chip is filled; the flag on a line is its severity's glyph. The class pins in `diff-line.test.tsx` are rewritten, not deleted.
- [x] The design-system page shows the three severities on a card, in the pager, in the tree and on a line, in the four combinations; screenshots updated on macOS.
- [x] Seen in the browser against `pnpm dev:fake`: a blocking finding on a removed line, in light and dark with both diffs, and a greyscale screenshot in which the three severities still read.
- [x] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- Where the mark sits on the line: stage 97.
- The finding types' glyphs and the mismatch's grey.

## Notes for later stages

- `status.ts` has `SEVERITY_WORD` beside `SEVERITY_STATUS`: the class for a severity's word where it stands in a line of text (the card's quiet line, the pager's summary), blocking filled. `SEVERITY_STATUS[s].className` is the chip: filled for blocking, `text-finding border-transparent` for major and minor. `POINT_TONE` is one `FINDING_TONE` for the three severities; its `chip` (the tour's point boxes) is the tint, `border-finding/25 bg-finding-bg text-finding`, not the severity chip.
- The flag on a line (`data-slot="finding-flag"`) is now a `<span>` holding ■ ▲ or ● in `text-kbd`, with `data-severity`; a mismatch's flag is still the bug `<svg>`. It still hides from line 1,000 and gives way to the number's hover and focus: stage 97 moves it into the lane.
- `POINT_MARK` is one `FINDING_MARK` for the three severities, on `finding-bg` with a `--finding` rail; the mismatch and the tour step's marks are unchanged.
- A row in the findings list and in the written-findings popover leads with the glyph (`data-slot="point-glyph"` in the list) where the bug was, and its `SeverityChip` takes `glyph={false}` so the glyph isn't said twice. A tour point's box leads with the glyph too.
- The color-blind blocks set `--finding`, `--finding-bg` and `--finding-foreground` to the foreground, `muted` and the background as hex values.
- The design-system page's two mock intent lines that used `text-severity-major` for a mismatch are `text-muted-foreground` with ⚠, the intent chips' glyph: a mismatch isn't a finding.
- The contrast pair "Finding chip" (`review-changes` on `review-changes-bg`) in the tour's group is stale, the same pair as "Changes requested badge"; left as it is.
