# Stage 89: A comment field that shows the comment

**Status:** Done (branch claude/stage-89-rich-comment-editor-b709f0, landed on main by its parent session)
**Depends on:** 88
**Owns:** `web/src/review/editor/`, rewritten; the fields' wiring in `CommentRow` (`web/src/review/diff/hunk-card.tsx`), the reply in `web/src/review/thread/review-thread.tsx`, the summary in `web/src/pages/review/PublishDialog.tsx`, and Quote reply's insert in `web/src/review/thread/selection-quote.tsx`; a new `src/domain/review/body-markdown.ts`, which writes a body's blocks back as Markdown, and the source text the parser keeps in `thread-body.ts` (additive: the thread view doesn't change); the ProseMirror packages in `package.json` and `pnpm-lock.yaml`; the editor's demo on the design-system page and its snapshots; `e2e/comment-editor.spec.ts`; this stage's text in `docs/architecture/ui-publishing.md` and `ui-threads.md`

## Read first

- Stage 88's doc and its notes: the per-host table (`HostComments`), Suggest change's rules, the blank line Bitbucket needs, and the live check that's still open.
- `docs/architecture/ui-publishing.md`, "The comment field" and "One body for both hosts": this stage replaces the first and keeps the second.
- `src/domain/review/thread-body.ts`: the blocks and spans a body is read into. The editor's document is these, and nothing else.
- [ProseMirror's guide](https://prosemirror.net/docs/guide/): schemas, transactions, node views, input rules.

## Goal

Stage 88's field is a textarea, so what a button does is write Markdown into it. A quote is `> `, bold is `**`, and Suggest change is a fence around the lines, in the field the reviewer is writing in. The reviewer reads around the syntax to read their own comment, and a reviewer who doesn't know Markdown can't tell what the comment will look like without Preview. This stage makes the field show the comment as it will read: bold is bold, a quote is a quote, and a suggestion is the diff it will be. The body posted to the host is still Markdown, written by us.

## Decisions

This stage writes them into `ui-publishing.md`, replacing "The comment field", with the textarea as the version before: the reviewer found raw Markdown hard to write in.

- **ProseMirror, used directly.** Its packages: `prosemirror-model`, `-state`, `-view`, `-transform`, `-commands`, `-keymap`, `-history`, `-inputrules`, `-schema-list` (and the three tiny helpers they pull in: `orderedmap`, `w3c-keyname`, `rope-sequence`). All are by one maintainer, pure JS, with no install scripts, and they're devDependencies like every other package, since the build bundles them. Tiptap and Lexical were the alternatives: each is a framework over the same idea, 3–4 MB unpacked, for a schema of a dozen nodes and a Markdown conversion we write ourselves either way. CodeMirror with the syntax hidden off the cursor's line was the other alternative: the Markdown stays the source, but the marks blink in and out as the caret moves, and a suggestion is still a fence with a picture over it. The PR says what the editor adds to the bundle, and the editor loads with a dynamic import when the first comment field opens, so a review page that writes nothing doesn't load it.
- **The document is the body's blocks.** The schema has a node or mark for each kind in `BodyBlock` and `Span`, and nothing more: paragraph, heading, quote, bulleted, numbered and task lists, code block (with its language), rule, table, suggestion; bold, italic, strikethrough, code, link; image and video. A body opens through `parseBody` and the conversion from blocks to a document, so a draft, a pasted body and a comment from the host are all read the way the page reads threads.
- **We write the Markdown.** `writeBody(blocks)` in `src/domain/review/body-markdown.ts` is a pure function. It writes CommonMark both hosts render, with a blank line before a list, quote, fence or table after text (stage 88's rule), and a backslash only where a character would otherwise start something: no escaped underscore in `AWS_KEY`, unlike Bitbucket's editor. Its tests are the stage's strictest:
  - `parseBody(writeBody(blocks))` gives back the same blocks, for every block kind and for generated documents (a seeded generator of our own, not a library);
  - `writeBody(parseBody(body))` is a fixed point: writing it twice gives the same text;
  - the domain's 90% branch coverage holds.
- **Nothing the reviewer didn't touch is rewritten.** The parser keeps less than the body has: a link to a scheme other than http(s) has no URL, an image outside the host's store has none, and HTML is text. So each block the parser reads also keeps its source text (additive: the thread view ignores it). A block whose blocks come back other than the source would read becomes a raw block, Markdown shown as is in the code font and edited as text, and is written back byte for byte. On a body written in this editor that never happens. Fail safe: changing a comment's meaning by opening it is the worst bug this field can have.
- **Suggest change is a block that looks like its diff:** the lines the comment covers above, removed, read only, in the code font; the new lines below in the code font, edited as text with their spaces kept. It's a node view, one per comment, at the top level only (where the parser reads one), and the button is off while there's one, saying so. Stage 88's per-host rules hold: off on a Bitbucket range until the live check says otherwise. A suggestion of nothing deletes the lines, and the block says so.
- **Markdown still types.** Input rules turn `**x**`, `_x_`, `~~x~~`, `` `x` ``, `# `, `> `, `- `, `1. `, `- [ ] `, `---` and ```` ``` ```` into what they write. Pasted Markdown is read as a body; pasted HTML through the schema; a pasted spreadsheet or page table becomes a table node (stage 88's `clipboard-table.ts`). A URL pasted over selected text links it. A format the PR's host doesn't render (the per-host table) has neither a button nor a rule.
- **The toolbar shows what's on.** It's stage 88's, a Base UI `Toolbar` with the same buttons, tooltips and three keys from the keymap, and each mark's or block's button is pressed (`aria-pressed`) where the selection has it. Link opens a small popover with the URL, on the button and ⌘K. ⌘↵ adds the comment and Esc cancels, as now; ⌘Z and ⇧⌘Z are the editor's history.
- **No Preview, no source view.** What's written is what it will look like, so the Write and Preview tabs go. A source view was rejected: the input rules serve a reviewer who types Markdown, and a toggle is UI for the few. A table's cells aren't edited in place: a table is one node, deleted or replaced whole, since cell editing would need `prosemirror-tables` for something review comments rarely hold.
- **The field is a text box to a screen reader:** `role="textbox"`, `aria-multiline`, labelled as the textarea was, its placeholder through `aria-placeholder`. Its focus outline is on the editable area, 2 px, as stage 88 settled.

## Order of work

1. **`writeBody` and the source text,** in the domain, with the round-trip tests. Nothing on the page changes yet.
2. **The schema and the conversion** between blocks and a document, tested on `EditorState` without a DOM, and the commands for the toolbar, also on state.
3. **The field:** the view mounted in a React component, the toolbar's pressed states, input rules, paste, the link popover, history, and the dynamic import.
4. **The suggestion's node view.**
5. **The three fields and Quote reply,** which inserts a quote node at the caret instead of text. Drafts in local storage are bodies, so a draft saved by stage 88 opens through the parser, and an unchanged draft saves as the same text.
6. **Remove stage 88's textarea code** that nothing uses any more (`markdown-edits.ts` and its tests), the demo, the docs.

## Definition of done

- [x] `writeBody`'s round-trip and fixed-point tests, a raw block for each kind of body the parser can't hold (a `javascript:` link, a foreign image, HTML, an unclosed fence), and a stage 88 draft that opens and saves unchanged.
- [x] Commands and input rules tested on state: each format on and off, lists in and out, a task's box, Suggest change on and off by host and range.
- [x] In a browser on both hosts' fake PRs: typing with the toolbar, with the keys and with Markdown; pasting Markdown, a URL over text and a table; undo and redo; a suggestion written in its block and posted as a ` ```suggestion ` fence the fake host receives; Quote reply.
- [x] The editor's chunk loads only when a field opens, and the PR states its size.
- [x] The field and the suggestion block in light, dark and the color-blind palette on the design-system page, 24 px targets, the focus visible, and the box not wrapping at 1024 px.
- [x] A screen reader's names: the field as a text box with its label, each toolbar button with its name and pressed state.
- [x] `pnpm check`, and the e2e suite after `pnpm build`.

## Out of scope

- Editing a table's cells, and adding a table other than by pasting one.
- @mentions, references, emoji, saved replies, attachments: the same as stage 88.
- Stage 88's live check, which is still the way to settle which formats Bitbucket renders and whether it anchors a range. This stage follows the per-host table as it stands.

## Notes for later stages

- **Raw blocks are decided by bytes, not blocks.** A top-level block opens raw unless `writeBody` writes it back as exactly the lines it was read from (`parseSourced`), not, as planned, unless its blocks read back the same: HTML and indented code read back as the same text blocks and would have been rewritten. So Markdown spelled another way (`* item`, `__x__`, a trailing space) opens raw too. A field left unchanged keeps its text as it opened, whole.
- **`writeBody` writes plainly, reads back, then escapes.** Each paragraph, heading and cell is written with no more escapes than always needed, read back with the parser, and written with every character that could start something escaped only when the plain one reads differently; if that fails too, as for a URL with an underscore in italics in bold, the spans are written as their text. Where Python-Markdown has no backslash escape it writes `&lt;` and `&amp;`. An item of more than one line is indented four spaces (`-   first`), as Python-Markdown nests.
- **Pasted Markdown is read the other way:** only a block the parser loses part of, a URL, stays raw; one spelled another way is read as blocks. A pasted suggestion stays its Markdown, as a raw block, since a comment's suggestion block is the one Suggest change puts in.
- **Bundle:** the editor chunk is 254,710 bytes minified, 79,609 gzipped, `writeBody` and `readBody` with it, loaded on the first field; the main chunk went from 1,136,790 to 1,119,998 bytes (342,536 to 337,197 gzipped). `comment-field.test.tsx` checks that nothing outside `web/src/review/editor/` imports ProseMirror or the editor's modules, and `e2e/comment-editor.spec.ts` that the chunk loads only when a field opens.
- **Testing in jsdom:** user-event's typing keeps a caret of its own that ProseMirror doesn't follow there, so component tests type with `web/src/testing/editor.ts` (`typeInField`, `selectInField`, `pressInField`, `pasteInField`), which edits the text at the caret as a browser does and lets ProseMirror read it. `web/src/testing/setup.ts` gives ranges empty rectangles and `document.elementFromPoint`, which ProseMirror measures with; a test that stubs them restores them after.
- **Paths outside Owns:** `src/domain/review/index.ts` exports `writeBody` and `readBody`; `thread-body.ts` exports `bareUrlAt`, `bareUrlSpan` and `linkUrl` for the writer; `web/src/review/index.ts`; the field's tests in `hunk-card.test.tsx`, `review-thread.test.tsx` and `ReviewPage.test.tsx`; `toContainText` for `toHaveValue` in `e2e/review.spec.ts`; and `e2e/playwright.config.ts`, where `comment-editor.spec.ts` was in no project, so stage 88's spec never ran: it's in `chromium` now.
- **Moved:** `Format` and `FORMATS` are in `editor/formats.ts`, `SuggestTool` in `editor/host-comments.ts`, and the field's props in `editor/field-props.ts`, so the page's eager modules import nothing of the editor. A field takes `onCancel` for an Esc it handles itself (the reply), and `autoFocus`, since it isn't there to focus until its chunk loads; a reply quoted into before its field is there quotes through the field's handle once it is.
- **Focus and the caret:** ProseMirror focuses without scrolling, so the field scrolls its box into view when it takes the focus, as a textarea's focus did; without it a box opened at the bottom of the screen stayed under it. And after a block goes in above the caret's line, Chrome types at the caret it had, though the page's selection reads right and ProseMirror sets nothing: the field clears the page's selection before it focuses, and ProseMirror sets it afresh (`caretTo` in `comment-editor.tsx`).
- **Typed before the editor is in:** the field renders its own editable element, plain text whose `input` saves the comment, and the editor mounts on that element (`new EditorView({ mount })`) in a passive effect, since the element's ref isn't attached during the editor's layout effects; asks of its handle before then wait for the view. The editor opens on the body the field opened with and puts what was typed in as one edit, without spaces at line ends, which would keep a block raw. Component tests wait for the editor with `editorIn` (`web/src/testing/editor.ts`); `comment-field-loading.test.tsx` is a file of its own, so the chunk is cold there.
- **A suggestion's long line** scrolls in `[data-slot=suggestion-code]` alone; the − and + are sticky, and `scrollMargin` and `scroll-pl-7` keep the caret clear of them and of the line's padding, so Home scrolls the code back to 0.
- **Quote reply on Bitbucket** is checked on a thread the spec posts with Comment now, since the fake Bitbucket PR has none.
- **Not checked live:** stage 88's live check still decides Bitbucket's formats, and whether it renders `-   first` and `&lt;` as GitHub does.
- **`fenceFor` in `thread-body.ts`** counts backticks only at a line's very start, so `composeBody` can close a legacy suggestion early on an indented run of backticks; `writeBody` has its own fence that counts past leading spaces.
