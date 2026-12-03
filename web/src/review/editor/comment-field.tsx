import { lazy, Suspense } from "react";
import { cn } from "../../lib/utils.ts";
import { type CommentFieldProps, FIELD_BOX } from "./field-props.ts";

export type { CommentFieldHandle, CommentFieldProps } from "./field-props.ts";

const CommentEditor = lazy(() => import("./comment-editor.tsx"));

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
