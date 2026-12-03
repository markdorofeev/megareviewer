import { lazy, type Ref, Suspense } from "react";
import { cn } from "../../lib/utils.ts";
import type { Format } from "./formats.ts";
import type { SuggestTool } from "./host-comments.ts";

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

const CommentEditor = lazy(() => import("./comment-editor.tsx"));

/** The box the field is drawn in, which keeps its place while the editor loads. */
export const FIELD_BOX = "flex min-w-0 flex-col rounded-md border border-input bg-background";

/**
 * A comment's field, which shows the comment as it will read and writes its Markdown. The editor
 * loads when the first field opens, so a page that writes nothing doesn't load it.
 */
export const CommentField = (props: CommentFieldProps) => (
  <Suspense
    fallback={
      <div data-slot="comment-field" aria-busy="true" className={cn(FIELD_BOX, props.className)}>
        <div className="h-8 border-b" />
        <div className="min-h-14" />
      </div>
    }
  >
    <CommentEditor {...props} />
  </Suspense>
);
