# Stage 95: Indigo is the reviewer

**Status:** Done (branch `claude/color-meaning-482cf8`; screenshots and `pnpm e2e` once at the slice's end, passing)
**Depends on:** 87, 92
**Owns:** the indigo and the AI tint outside the AI review's control and the Tour button: the clarification panel in `web/src/pages/review/PointCard.tsx`, `web/src/pages/preferences/Suggested.tsx`, `ModelAction.tsx`, `PreferenceList.tsx` and `ScopeNav.tsx` (the AI entries' icons and counts), the title in `web/src/review/thread/suggestion-diff.tsx` and `web/src/review/editor/suggestion-view.ts`, the tour's own marks in `web/src/pages/review/Understand.tsx` (step numbers, file boxes, the "Tour step N" strip), `ProgressStrip.tsx`, the running check and the merged state in `web/src/lib/status.ts`, the open thread's bar in `web/src/review/thread/comment-card.tsx`, the selection wash in `web/src/review/diff/diff-line.tsx` and the hunk highlight's fill in `hunk-card.tsx`; the `thread-marker`, `ci-running`, `ci-running-bg`, `pr-merged` and `pr-merged-bg` tokens; their tests, contrast pairs and design-system swatches; the sentences on the AI's tint in `docs/architecture/ui-review-page.md`, `ui-points.md`, `ui-layouts.md`, `ui-threads.md` and `docs/design/tour.md`

## Read first

- [The slice in the plan README](README.md#twenty-sixth-slice-one-meaning-per-color).
- `docs/architecture/ui-review-page.md`, "Each color in it means one thing", and `docs/design/tour.md`, "Tour is in the AI's tint".
- [Stage 96](96-ai-review-and-tour-highlighted.md): what keeps the tint. This stage leaves `LayoutSwitch.tsx`, `ClaudeElement.tsx`, `RerunModel.tsx` and the `ai` button variants to it.

## Goal

After every jump the reviewer looks for where they are, and that mark is indigo. Today indigo is also everything the model wrote, the tour's marks, a running check, an open thread and a link. This stage leaves indigo to the reviewer: where they are, what they chose and what they'll press. The tint that remains is stage 96's, on two controls.

## Decisions

This stage writes them into the architecture file of each part, with the alternatives.

- **An indigo line or a solid fill is the reviewer.** The focus ring, the current file's bar, the current finding's or thread's ring, the current tab, the current tour step (its filled number, its 2 px border and its "current" pill), selected lines, the filled primary button, checked controls, hover, and links in text. None of these change.
- **What the model wrote loses its hue.** The clarification panel is a neutral subtle panel that names Claude as its author, as a thread reply names a person. The suggested-preferences card is a neutral card. Sparkles and the AI entries' counts are `muted-foreground`. The preferences page's model actions are `outline` buttons. "Suggested change" is muted text. After an AI review nearly all the prose on the page is the model's, so a tint on all of it separates nothing; what megareviewer can say that others can't is which claims its code checked, and that's a sentence.
- **The tour's marks that aren't the current step are neutral:** the step numbers and file boxes in the Tour layout, and the "Tour step N" strip above the code. The step's mark on a line number keeps the primary until stage 97 gives it a place in the lane; a grey mark there would read as a mismatch's.
- **A row's background is the diff's.** Selected lines keep their 3 px rail and lose the 15% wash. A highlighted hunk keeps its 2 px ring and loses its 5% fill.
- **Running and merged are neutral.** A running stage or check is foreground text with ◌ and its motion; a merged PR is a neutral badge with its icon and word. `ci-running`, `ci-running-bg`, `pr-merged` and `pr-merged-bg` are deleted. Violet is then on one thing, the accent of Request AI review before a run.
- **An open thread's bar is neutral;** the avatar says a person wrote it. `thread-marker` is deleted.
- **Links stay indigo.** Ink with a permanent underline was the alternative: more lines on the page than the hue it saves. The test after a jump is that the only indigo outline or bar in the tree and the code is where the reviewer is.
- **The activity calendar stays indigo:** it's the reviewer's own activity, off the review page.

## Definition of done

- [x] `bg-ai-soft`, `border-ai-soft-bd` and `text-primary` on model-written content are gone from the owned files; what's left of the tint is in `LayoutSwitch.tsx`, `ClaudeElement.tsx`, `RerunModel.tsx`, `ui/button.tsx` and the tour's arrival in `globals.css`.
- [x] The deleted tokens are gone from `globals.css`, the `@theme` block, the contrast script and the design-system page; the new neutral pairs are in the script in all four themes.
- [x] Tests: the clarification panel names Claude and has no tint class (`ReviewPage.test.tsx` pins `border-ai-soft-bd` today); a selected line has the rail and no wash; the running and merged statuses keep their glyph and word. `e2e/review.spec.ts` still finds a row's tint clear at rest.
- [x] After "Start" lands on a finding, in the browser against `pnpm dev:fake`: the only indigo outline or bar in the tree and the code is the current place. Light and dark.
- [x] Design-system screenshots updated on macOS in the four combinations.
- [x] `pnpm check` and `pnpm e2e` pass.

## Out of scope

- The AI review's control and the Tour button: stage 96.
- The step's mark on a line number and the add-a-comment fill on a number: stage 97 and unchanged.
- The Overview's and the flow diagrams' hover highlights.

## Notes for later stages

- Neutrals chosen: the clarification panel is `bg-surface-subtle` with the plain border, each answer under a visible "Claude" (the run's family) in `text-caption font-medium text-muted-foreground`, with " answered:" for screen readers; the suggested-preferences list is a plain card; the preferences' model actions and Add are `outline` buttons. A tour step box off the current one is `border-border bg-background`, hovered `surface-row`, its number `muted-foreground` in an `input` ring; the "Tour step N" strip is `bg-muted text-foreground`.
- An open thread's bar is `bg-foreground`, so it stays apart from an outdated one's and a draft's `muted-foreground`. A merged PR is `text-foreground bg-secondary border-border`; a running check and stage are `text-foreground`.
- A selected line now takes the same 3 px `ring` rail as the focused line and the open comment box (it had only the wash), so the selection still shows. `e2e/review.spec.ts`'s check that a row's `::before` tint is clear at rest still holds: the wash was the only `::before` on a row.
- Left to stage 96, as its doc says: `ClaudeElement.tsx` (including the sparkle beside "No AI review yet", still `text-primary`), `RerunModel.tsx`, `LayoutSwitch.tsx`, `ModelMenu.tsx`'s `ai-quiet` variant and `ui/button.tsx`'s `ai-strong` and `ai-quiet`, which no file outside the AI review's control uses any more. The `ai-soft` tokens stay for them and for the tour step's mark on a line number (`POINT_MARK.step`), which stage 97 moves into the lane.
- "Open in code" on a tour excerpt stays a ghost button in the primary: it's an action the reviewer presses.
