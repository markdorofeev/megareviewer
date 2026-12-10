# Stage 101: No amber rail or indigo outline in the code

**Status:** Done (branch `claude/bar-joins-card-3d9a56`; screenshots and `pnpm e2e` once at the end, passing)
**Depends on:** 100
**Owns:** a code row's gutter and edge in `web/src/review/diff/diff-line.tsx`, `PointLine`, `PointLanding` and the hunk's outline in `hunk-card.tsx`, the current card's and thread's ring in `PointCard.tsx` and `review-thread.tsx`, the page's highlight and current-point plumbing in `ReviewPage.tsx` and `HunkView.tsx`, the landing's bar in `globals.css`, the design-system's marked lines, the rail's contrast pairs and their tests; `docs/architecture/ui-points.md`, `ui-review-page.md`, `ui-threads.md`, `ui-publishing.md`, `ui-design-system.md` and `ui-layouts.md`

## Goal

After stepping to a finding under lines 127 to 138, in dark, the user saw an amber rail down twelve lines above the card, an indigo ring around the card, and a second indigo outline around the whole hunk, edge to edge. Their words: "just drop all these yellow lines on top and indigo border everywhere in the code. Also from the new comment." This stage takes those away and adds nothing.

## Decisions

- **No line carries a mark for a point,** a finding's or a mismatch's, current or not. The rail, the current-point plumbing that fed it, the landing's bar draw-down and the rail's contrast pairs are gone; `data-point-mark` is only on a tour step's numbers. The landing's wash stays, with `data-point` on the rows.
- **No ring on the current card,** a finding's, its folded line's or a thread's. The card keeps `data-current` for the page and the tests; nothing the reviewer sees marks it but the pager's title, which names it.
- **No outline on the hunk the reviewer went to.** The highlight had nothing else to do, so it's gone whole: the page's state, the card's prop and attribute, and the step where the first Esc in the map cleared it before going back, which would now be an Esc that does nothing visible.
- **No indigo on a new comment.** The open box's lines carry nothing; its header names them, and its border is the card's neutral one. A drag down the numbers is a selection while it lasts and shows the selection's rail (`selecting`), and the box replaces it when the drag ends. `data-marked` stays on the open box's lines, as data.
- **A text field in the code shows its focus in the foreground,** not the primary: the comment box's editor, a thread's Reply, Ask Claude and a rule's form on a finding's card. A text field takes `:focus-visible` on a click too, and the comment box opens focused, so its primary outline was the indigo border the user still saw on a new comment. One rule in `globals.css` scopes it to text fields inside a file's card, a hunk's card or a thread's or draft's card (`file-card`, `hunk-card`, `comment-card`), which also reaches the threads under Earlier comments and on files without a card; the shared `Input`, `Textarea` and `CommentField` keep the primary elsewhere, in the publish dialog, the composer and the tree's filter. Same 2 px; the foreground is 3:1 or more on the field and on the card or thread around it in the four themes. Rejected at the user's word: the primary as a text field's focus border in the code.
- **Kept:** keyboard focus, the focused row's rail and the `:focus-visible` outline in the primary on buttons, cards, rows and hunks, which shows only from the keyboard; the selection's rail; a tour step's grey rail while the map is open from that step; the card's own short amber bar; the pager, the tree's marks, filled primary buttons and links. None of the removed marks was an element's only focus indicator: the cards and the hunk take the global focus outline.
- **Rejected at the user's word:** a rail on the current point's lines, a ring on the current card, a ring on the hunk the reviewer went to, and the primary on the comment box. The cost: after stepping to a finding, the pager's title and the scroll position are what say which one is current, and nothing on a line says which lines a finding rests on.

## Definition of done

- [x] Unit tests: no point's line carries a rail or `data-point-mark`, which a tour step's still do; a drag down the numbers shows the selection's rail and the open box's lines show none; neither the current card nor its hunk is ringed, before Start, after it and after Next finding, and the card still carries `data-current`.
- [x] `e2e/review.spec.ts`: the card at the code's inset, no rail, no ring on the card or its hunk, before Start, after it and after Next finding.
- [x] `pnpm check:contrast`: the finding's and the mismatch's rail pairs are gone; the step's rail and the focus and selection rail stay; a text field's focus in the foreground on `background`, `card` and `thread-bg`.
- [x] `e2e/comment-editor.spec.ts`: after a click, the new comment's field and a thread's Reply show a 2 px foreground outline, the tree's filter a primary one; `clarifications.spec.ts`: Ask Claude's field the foreground.
- [x] Seen in the browser with `web-mock` on `/pr/github/acme/shop/128`, dark and light: before Start, after Start, after Next finding, during a drag down the numbers and with the box open on the lines.
- [x] `pnpm check` and `pnpm e2e` pass; design-system screenshots updated.

## Notes for later stages

- `--landing-bar` still spaces the wash and the cards' unfold in the landing's timeline, though nothing draws a bar in it now.
- The design-system page's hunk of marked lines under the finding cards is gone with what it showed.
