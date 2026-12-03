# Stage 87: A comment editor on both hosts

**Status:** In progress (branch claude/stage-87-comment-editor-ad6d64): built and checked on the fake hosts; the live check is open (below)
**Depends on:** 23 (line comments), 40 (review threads)
**Owns:** `web/src/review/editor/`; the fields of `CommentRow` in `web/src/review/diff/hunk-card.tsx`, the reply field in `web/src/review/thread/review-thread.tsx` and the summary in `web/src/pages/review/PublishDialog.tsx`; the format keys in `web/src/lib/keymap.ts`; the per-host table that replaces `RANGE_NOTES` in `web/src/pages/review/ReviewPage.tsx`; `fenceFor`'s export from `src/domain/review/thread-body.ts`; a range's anchor in `src/adapters/bitbucket/publish.ts` and its fixtures; the editor's demo on the design-system page; this stage's text in `docs/architecture/ui-publishing.md`, `ui-threads.md` and `git-hosts.md`

## Read first

- `docs/architecture/ui-publishing.md`, the paragraph on the comment box: why it lost its Suggest a change toggle and its severity picker, and why it has Write and Preview.
- `docs/architecture/ui-threads.md`: suggestions in the host's format, and the parser that reads bodies.
- `docs/architecture/git-hosts.md`: a range's comment goes on its last line on Bitbucket.
- The spike's prototype, on `claude/proper-editor-comments-spike-99aeb9`: `web/src/review/editor/` and its wiring in `CommentRow`.

## Goal

A comment is typed into a bare textarea. A reviewer who wants a list, a link or a suggested change types the Markdown by hand, and for a suggestion copies the lines out of the diff. GitHub's own box has tools for all of these, and so does Bitbucket's. This stage gives every comment field here the tools both hosts' boxes share, with a body that reads the same on either host once it's posted.

The fields are the draft on a line (with Comment now), a reply in a thread and the review's summary. The summary has no lines, so it gets no Suggest change.

## What the spike found

- **A textarea with tools, as GitHub's is.** GitHub's box is a textarea with a toolbar; Bitbucket's is a rich-text editor that writes Markdown, escapes every underscore and bracket, and garbled 70 of 178 comments in the parser's first version. A rich-text editor here (Tiptap, Lexical, Milkdown) would make the same round trip, need a node of its own for a suggestion, and be a large dependency. CodeMirror would color the Markdown, for 150 KB and a field whose focus and keys aren't a textarea's. The textarea adds nothing to `package.json`.
- **An edit is a pure function** of the text and the selection, returning one replacement and the selection after it (`markdown-edits.ts`), and the field makes it through `document.execCommand("insertText")`, so the browser's undo takes it back in one step and React hears an input event. That command is deprecated and still the only one that keeps the undo stack; GitHub's own toolbar uses it. jsdom has none, so the field falls back to `setRangeText` and an input event there.
- **Checked in the browser** on the mock server: ⌘B, undo and redo, Suggest change on a line (its lines filled, the caret at their end, Preview showing the diff), and Enter continuing and ending a list. 22 unit tests of the edits.
- **Bitbucket writes a suggestion the way GitHub does.** Bitbucket Cloud has suggested changes since July 2025, and its editor stores one as a ` ```suggestion ` fence in the comment's Markdown, on an inline comment: [atlassian/aui#5554](https://bitbucket.org/atlassian/aui/pull-requests/5554), comment 2012699320, read from the public API. So one body serves both hosts. Its editor ends the body with a paragraph holding only a zero-width non-joiner (U+200C).
- **Bitbucket's renderer looks like Python-Markdown:** its code blocks come back as `codehilite`. Python-Markdown needs a blank line before a list after a paragraph, and has strikethrough, task lists and tables only as extensions. The public comments read show headings, bold, quotes and bulleted lists rendered; none used strikethrough, a task list or a table.
- **Bitbucket's comments carry `start_from` and `start_to`** in `inline` (null on every comment read), and the adapter already reads them on threads, but `git-hosts.md` says `inline` takes one line, so a range's comment is posted on its last line. A suggestion of three lines on a comment anchored on one would replace that one line when it's applied.

## Decisions

This stage writes them into `ui-publishing.md`, `ui-threads.md` and `git-hosts.md`, each with its alternatives.

- **A toolbar over the field,** one Base UI `Toolbar`, so it's one Tab stop with arrow keys inside it: heading, bold, italic, strikethrough; quote, code, link; bulleted, numbered and task lists; then Suggest change, the one with a word. Each button's name and key are in its tooltip, the key read from the keymap. A button never takes the focus from the field (`mousedown` is prevented), since the edit acts on the field's selection. Pressed again on text it made, a button takes its marks off.
- **One body for both hosts.** What a button writes is what both hosts render: a list or quote after a line of text gets a blank line above it, which Python-Markdown needs and GitHub doesn't mind, and so does a fence. A format a host shows as its raw characters has no button on that host's PRs: the live check below decides which, and the table that holds it is per host beside the range's note. Writing Bitbucket's escaped Markdown was the alternative; GitHub would show the backslashes.
- **Suggest change** puts the lines the comment is on in a ` ```suggestion ` block after the caret's line, with a fence longer than any run of backticks in them (`fenceFor`), and leaves the caret at the end of their last line. It's offered where the page has the lines: a draft or a reply on the head's side, on lines a part shows. A reply's lines are its thread's, and not on an outdated thread. The toggle that stacked a second field in the draft was the version before; the block in the text is what both hosts read, and what the reviewer can see and edit.
- **A range on Bitbucket is anchored as a range** if the live check shows `start_to` is taken on a new comment, and the note that it goes on the last line goes. If it isn't, Suggest change on a Bitbucket range is disabled, saying it would replace only the last line: a suggestion that applies to fewer lines than it shows is worse than none.
- **The field is in the code font while it holds a suggestion,** since its lines are code whose spaces matter. The sans font throughout was the spike's, and lined nothing up; GitHub's setting for a fixed-width field is one more setting here.
- **Three keys: ⌘B, ⌘I and ⌘K,** in the keymap, working only in a comment field. They're the keys of every editor a reviewer writes in, Bitbucket's included. GitHub's others (⌘E, ⌘⇧7, ⌘⇧8, ⌘⇧., ⌘G for a suggestion) are left out by the keymap's rule: the buttons are there, and no reviewer has asked.
- **Typing helps as both hosts' boxes do.** Enter at the end of a list item starts the next, numbered on a numbered list and open on a task list; on an empty item it ends the list; ⇧Enter is a plain newline. A URL pasted over selected text links it. A table copied from a spreadsheet or a page pastes as a Markdown table, its pipes escaped.
- **Quote reply.** Text selected in a thread's comment gets a Quote button, as code gets a Comment button, and it opens the thread's reply with the text as a quote. It's the pointer's shortcut; the keyboard's way is copying into the reply.
- **The Bitbucket editor's trailing U+200C** is read as nothing, so a thread doesn't end in an empty paragraph.

## Order of work

1. **The live check, first,** since it decides two decisions. Post one comment to a scratch PR on each host, from a test of the adapter or a script beside the recorders, never from CI: every format the toolbar writes, a table, a list straight after a paragraph, and a three-line suggestion on a range (on Bitbucket with `start_to`). Read back how each host rendered it, GitHub's `body_html` and Bitbucket's `content.html`, and record both as fixtures with the names stripped. Look at both on the hosts' pages and apply the suggestion on each. The user names the scratch PRs; without them, follow the plan README's rule for credentials and leave the check as an open issue, with every format's button kept on both hosts.
2. The edits and their tests, from the spike's, with the blank-line rule, the table paste and the code-font rule.
3. The field, in the three places, with the per-host table.
4. Bitbucket's range anchor, if the check allows it.
5. Quote reply.
6. The design-system demo, and the docs.

## Definition of done

- [ ] The live check's fixtures, and a test that every format a host's toolbar offers renders there as itself (`<del>`, a checkbox, a table), from the recorded HTML. Open: see **Open issues**.
- [x] The edits' unit tests cover each format on and off, a selection over several lines and one ending after a newline, the blank line above a list or fence, Suggest change with fences inside the lines, Enter on each kind of item, the URL and table pastes, and nothing changed where no edit applies.
- [x] A component test: a button acts on the field's selection and leaves the focus in the field; ⌘B, ⌘I and ⌘K work in a field and nowhere else; the toolbar is one Tab stop.
- [x] In a browser, one undo takes back each button's edit, on the draft, a reply and the summary.
- [x] Suggest change offered and disabled as decided on both hosts, and a Bitbucket range posted as the check decided, with the adapter's contract suite passing.
- [x] The toolbar in light, dark and the color-blind palette on the design-system page, its targets 24 px, and the field's row not wrapping in a draft at 1024 px.
- [x] One e2e spec per host on the fake server: a formatted draft with a suggestion, submitted, and its body as the fake host received it.
- [x] `pnpm check` and the e2e suite pass.

## Out of scope

- @mentions, `#` references and emoji: they need the people and PRs of the repository from the host, a port's worth of work (the spike's second tier).
- Saved replies, editing and deleting posted comments, and reactions.
- Attachments: neither host has a public API to upload one. GitHub's CLI uses one that isn't documented and wants write access.
- Slash commands, and GitHub's other keys.
- A Preview that renders as the PR's host would. Preview is the page's parser, which renders what both hosts' comments use, so on Bitbucket it can show a format the host doesn't; the toolbar not offering one is the guard.
- `CommentComposer` and `ReviewSubmitPanel`, which only the design-system page uses.

## Open issues

- **The live check hasn't been run.** The user chose to skip it, so no comment was posted to a real PR. `scripts/record-comment-formats.ts` posts it (every format, a table, a list straight after a paragraph and a three-line suggestion on a range, with `start_to` on Bitbucket) to a scratch PR the user names, reads back `body_html` or `content.html`, and writes `comment-formats.json` beside each host's fixtures with no names in it. Once both are recorded: add the test that each format in a host's row of `HOST_COMMENTS` (`ReviewPage.tsx`) renders there as itself, take out of Bitbucket's row any format it shows raw, and, if Bitbucket anchored the range and applied the suggestion to all three lines, post a range with `start_to` in `src/adapters/bitbucket/publish.ts` and drop Bitbucket's `rangeNote` and `rangeSuggestionOff`. Until then, every format's button is on both hosts, a Bitbucket range goes on its last line, and Suggest change is off on a Bitbucket range, saying why.

## Notes for later stages

- **Paths outside Owns:** the Bitbucket thread adapter (`src/adapters/bitbucket/threads.ts`) drops the U+200C paragraph Bitbucket's editor ends a body with, since that's where the host's bodies are read into domain terms; `HunkView.tsx` passes the per-host table on; `web/src/review/thread/selection-quote.tsx` is Quote reply's button; `scripts/record-comment-formats.ts` is the live check's recorder; `e2e/comment-editor.spec.ts` holds the two hosts' specs.
- **The per-host table** is `HOST_COMMENTS` in `ReviewPage.tsx`, of type `HostComments` (`web/src/review/editor/host-comments.ts`): a host's formats, its range note, and why Suggest change is off on a range. A component takes it as `hostComments` in place of `rangeNote`.
- **The field's focus outline** stays on the textarea, inset by 2 px, not on the box around the toolbar and the field as the spike had it: the design-system page's accessibility walk asks every focused element for its own 2 px outline.
- **Suggest change is offered on a context line** a part shows, as GitHub allows, and on a blank line it writes an empty block, which deletes the line.
- **A table is pasted from HTML only.** Tab-separated text alone isn't read as one: a spreadsheet puts HTML on the clipboard too, and code indented with tabs would otherwise paste as a table.
