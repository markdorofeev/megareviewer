# Stage 93: Nothing but a finding is amber

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end, passing)
**Depends on:** 61, 87, 88
**Owns:** the amber that isn't a finding's: the draft comment's bar, chip and borders (`web/src/review/thread/comment-card.tsx`, `web/src/review/diff/hunk-card.tsx`, `web/src/review/pr/comment-composer.tsx`, `review-submit-panel.tsx`, `web/src/pages/review/PublishDialog.tsx`), the warning strip (`web/src/review/shell/banners.ts`), the pending verdict in `web/src/lib/status.ts`, the intent panel's *missing* and *unrequested* chips (`web/src/pages/review/IntentPanel.tsx`), the Connections button's issue state (`web/src/app/ConnectionsButton.tsx`), the `diff-mod-fg` token, with their tests, contrast pairs and design-system swatches; the color table in `docs/architecture/ui-design-system.md`

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color): the rule, the numbers and the order.
- `docs/architecture/ui-design-system.md`, `ui-threads.md` and `ui-review-page.md`.
- `web/src/styles/globals.css`: `--review-pending` and `--review-pending-bg`, `--diff-mod-fg`.
- `scripts/check-contrast.mjs`: `PAIRS`, and how the four themes are built. It reads only six-digit hex values out of a block.

## Goal

Amber is one value under three token names today (`severity-minor`, `review-pending`, `diff-mod-fg`: `#9A6700`, dark `#FBBF24`), so a minor finding, the reviewer's own draft, a pending review, a warning and two intent chips are one color. Stage 94 gives every finding that amber. This stage takes it away from everything else first, so the two never meet.

## Decisions

This stage writes them into `docs/architecture/ui-design-system.md` and the file of each part, with the alternatives.

- **The rule gets a home.** A table in `ui-design-system.md`, "What each color means", one row per hue with its one owner: green and red are the diff and the PR's state, amber is a finding, indigo is the reviewer, the AI's tint is the AI review's control and the Tour button, the cool hues are syntax, and everything else is grey. This stage writes the table as the slice will leave it and marks the rows later stages make true. `ENGINEERING.md`'s UI section gets one bullet, "One owner per hue", that points at it.
- **A draft is told by its word, not a color.** The draft card's bar is neutral, strong enough for 3:1 on `thread-bg`, and its "Draft · posts when you submit the review" chip is a neutral chip. The composer's, the submit panel's and the publish dialog's amber left borders are the same neutral. The reviewer's avatar goes on the draft as it does on a thread only if the page already knows it; nothing is fetched for it.
- **A warning is a neutral strip.** `WARNING` is a bordered strip on `muted` with the foreground text. If it has an icon, it isn't a triangle: ▲ means a major finding. megareviewer's warnings say it saw less than everything; they keep their place, full width above what they're about, which is what makes them seen. Amber kept for warnings and taken from findings was the alternative: a warning is read where it stands, a finding is searched for.
- **A pending review, an intent mismatch and a connection with an issue are neutral chips** with their glyph and word. *Contradicts* keeps its red.
- **`diff-mod-fg` is deleted.** No component uses it: a modified file is already neutral in the tree.
- **`review-pending` and `review-pending-bg` stay until stage 94,** which renames what's left of them, the minor finding's tint, to the finding's tokens. After this stage nothing else uses them.

## Definition of done

- [x] No class or variable with `review-pending` is left outside the minor finding's sites (`diff-line.tsx`, `status.ts` `SEVERITY_STATUS.minor`, `PointStepper.tsx`), and `diff-mod-fg` is gone from the tokens, the `@theme` block and the design-system page.
- [x] Every changed pair is in `scripts/check-contrast.mjs` in all four themes: the draft bar and the neutral strip's border at 3:1, each chip's text at 4.5:1. Pairs that no longer exist are removed.
- [x] A component test for the draft card, the warning strip, the pending verdict and the two intent chips: none has an amber class, each still says its state in words.
- [x] The design-system page shows them; its screenshots are updated on macOS in the four combinations.
- [x] The table is in `ui-design-system.md`, and each changed sentence in the architecture and design files says what it was and why it changed.
- [x] Seen in the browser against `pnpm dev:fake`, light, dark and the color-blind diff: a draft beside a minor finding, a warning strip, the intent panel.
- [x] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- The finding's own colors: stage 94.
- Red and green outside the diff. *Contradicts*, changes requested, a failed check and `DANGER` keep their red.
- The resolved and outdated thread bars.

## Notes for later stages

- The neutral is `muted-foreground` throughout: the draft's bar and borders (3:1 on `thread-bg`, `popover` and `surface-subtle`), the warning strip's border (on `background`, `card` and `popover`; `input` would have been 2.8:1 on the dark dialog), the Connections row's bar. Chips are `bg-muted` with `border-border`: the draft chip and a pending verdict in `muted-foreground` text, as a draft PR is; the intent's chips and the Connections issue in `foreground`, as the mismatch point's chip is.
- The warning strips' ⚠ is ⓘ, and the Connections button's glyph for an issue is lucide's `CircleAlertIcon`; a failing connection keeps its triangle in red. The intent mismatch chips keep their ⚠, the decision being "with their glyph".
- `review-pending` and `review-pending-bg` are now read only by the minor finding's sites (`diff-line.tsx`, `SEVERITY_STATUS.minor`, `PointStepper.tsx`) and their contrast pairs; the swatches in `Foundations.tsx`'s "Review states" group still show them for stage 94 to remove.
- The intent panel isn't on the design-system page; `IntentPanel.test.tsx` covers its chips. Screenshots and `pnpm e2e` wait for the slice's end, as the README says.
