import type { Ref, RefObject } from "react";
import { cn } from "../../lib/utils.ts";
import type { Format } from "./formats.ts";
import type { SuggestTool } from "./host-comments.ts";

// What the field takes, apart from the editor, so the page can import it without loading it.

/** What a page asks of a comment field: the focus, and text quoted from a thread put in. */
export interface CommentFieldHandle {
  /** Focuses the field with the caret at the end of what's written. */
  readonly focus: () => void;
  /** Quotes text from a thread at the caret, with a line after it to write under it. */
  readonly quote: (text: string) => void;
}

export interface CommentFieldProps {
  readonly ref?: Ref<CommentFieldHandle>;
  /** The comment's Markdown, as it's saved and posted. */
  readonly value: string;
  /** The Markdown the field now writes, each time what it says changes. */
  readonly onChange: (body: string) => void;
  readonly "aria-label"?: string;
  readonly "aria-invalid"?: boolean;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  /** Takes the focus once it's shown. */
  readonly autoFocus?: boolean;
  /** The formats the PR's host renders as themselves; every one unless said. */
  readonly formats?: readonly Format[];
  /** Suggest change, where the page has the lines the comment is on; left out elsewhere. */
  readonly suggest?: SuggestTool;
  /** ⌘↵ (Ctrl+↵ off macOS). */
  readonly onSubmitShortcut?: () => void;
  /** Esc, taken by the field, where the page around it wouldn't cancel the comment. */
  readonly onCancel?: () => void;
  readonly className?: string;
}

/** The box the field is drawn in. */
export const FIELD_BOX = "flex min-w-0 flex-col rounded-md border border-input bg-background";

/**
 * The editable area: it keeps the comment's spaces and line breaks, as ProseMirror needs, and its
 * focus outline is inside the box the toolbar shares.
 */
export const EDITABLE = cn(
  "flex min-h-14 flex-col gap-2 rounded-b-md px-2.5 py-2 text-ui break-words whitespace-pre-wrap",
  "focus-visible:-outline-offset-2",
  "[&_.ProseMirror-selectednode]:outline-2 [&_.ProseMirror-selectednode]:outline-ring",
);

/** The field before its editor is in: plain text, typed into as the editor's chunk loads. */
export interface EarlyField {
  /** The body it opened with. */
  readonly opened: string;
  /** The text typed into it before the editor took it over, or null when nothing was. */
  typed: string | null;
  /** The editor has the element: the field's own handlers stop. */
  taken: boolean;
}

/** What the field hands its editor: the element it takes over, and what was typed there. */
export interface EditorProps extends CommentFieldProps {
  readonly editable: RefObject<HTMLDivElement | null>;
  readonly early: RefObject<EarlyField>;
}
