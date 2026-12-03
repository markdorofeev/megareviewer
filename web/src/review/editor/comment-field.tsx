import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "../../lib/utils.ts";
import { type CommentFieldProps, type EarlyField, EDITABLE, FIELD_BOX } from "./field-props.ts";

export type { CommentFieldHandle, CommentFieldProps } from "./field-props.ts";

const CommentEditor = lazy(() => import("./comment-editor.tsx"));

/** A plain-text field's text, its line breaks as the browser wrote them. */
const plainText = (element: HTMLElement): string => {
  let text = "";
  const read = (node: Node) => {
    for (const child of node.childNodes) {
      if (child instanceof Text) text += child.data;
      else if (child instanceof HTMLBRElement) text += "\n";
      else if (child instanceof HTMLElement) {
        if (/^(DIV|P)$/.test(child.tagName) && text !== "" && !text.endsWith("\n")) text += "\n";
        read(child);
      }
    }
  };
  read(element);
  return text;
};

/**
 * A comment's field, which shows the comment as it will read and writes its Markdown. The editor
 * loads when the first field opens, so a page that writes nothing doesn't load it. Until it's in,
 * the field is plain text holding the comment's Markdown, saved as it's typed, and the editor takes
 * over the same element, focus and all, reading what's there as a draft is read.
 */
export const CommentField = (props: CommentFieldProps) => {
  const {
    value,
    onChange,
    "aria-label": label,
    "aria-invalid": invalid,
    placeholder,
    disabled = false,
    autoFocus = false,
    onSubmitShortcut,
    onCancel,
    className,
  } = props;
  const editable = useRef<HTMLDivElement>(null);
  const early = useRef<EarlyField>({ opened: value, typed: null, taken: false });

  // biome-ignore lint/correctness/useExhaustiveDependencies: the plain field is set up once, as it opens.
  useLayoutEffect(() => {
    const element = editable.current;
    if (element === null || early.current.taken) return;
    element.textContent = value;
    if (!autoFocus) return;
    element.focus({ preventScroll: true });
    document.getSelection()?.collapse(element, element.childNodes.length);
    element.scrollIntoView?.({ block: "nearest" });
  }, []);

  // The editor's own once it has the element.
  useEffect(() => {
    const element = editable.current;
    if (element === null || early.current.taken) return;
    element.contentEditable = disabled ? "false" : "plaintext-only";
  }, [disabled]);

  return (
    <div
      data-slot="comment-field"
      className={cn(
        FIELD_BOX,
        "has-aria-invalid:border-destructive",
        // Off while a reply posts: its text stays readable, and quieter, not faded.
        disabled && "cursor-not-allowed text-muted-foreground",
        className,
      )}
    >
      <Suspense fallback={<div aria-hidden="true" className="h-8 border-b" />}>
        <CommentEditor {...props} editable={editable} early={early} />
      </Suspense>
      <div className="relative min-w-0">
        {value === "" && placeholder !== undefined && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 left-2.5 text-ui text-muted-foreground"
          >
            {placeholder}
          </span>
        )}
        {/* biome-ignore lint/a11y/useSemanticElements: the editor takes this element over, and ProseMirror edits a contenteditable, not a textarea. */}
        <div
          ref={editable}
          role="textbox"
          tabIndex={0}
          aria-multiline="true"
          aria-label={label}
          aria-invalid={invalid}
          aria-placeholder={placeholder}
          data-slot="comment-editor"
          className={EDITABLE}
          onInput={(event) => {
            if (early.current.taken) return;
            const text = plainText(event.currentTarget);
            early.current.typed = text;
            onChange(text);
          }}
          onKeyDown={(event) => {
            if (early.current.taken || event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && onCancel !== undefined) {
              event.stopPropagation();
              onCancel();
            } else if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              onSubmitShortcut
            ) {
              event.preventDefault();
              onSubmitShortcut();
            }
          }}
        />
      </div>
    </div>
  );
};
