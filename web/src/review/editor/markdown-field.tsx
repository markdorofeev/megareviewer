import { Toolbar } from "@base-ui/react/toolbar";
import {
  Bold,
  Code,
  FileDiff,
  Heading,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Strikethrough,
  TextQuote,
} from "lucide-react";
import { type ComponentProps, type Ref, useRef } from "react";
import { chordKeys, isMac, matchesChord, type ShortcutId, shortcut } from "../../lib/keymap.ts";
import { Button } from "../../ui/button.tsx";
import { Textarea } from "../../ui/textarea.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import {
  type Edit,
  enterEdit,
  type FieldState,
  type Format,
  formatEdit,
  pasteEdit,
  suggestionEdit,
} from "./markdown-edits.ts";

const stateOf = (field: HTMLTextAreaElement): FieldState => ({
  text: field.value,
  start: field.selectionStart,
  end: field.selectionEnd,
});

/**
 * Makes the edit as typing would, so ⌘Z takes it back in one step and React hears an input event.
 * jsdom has no execCommand, so there the text is set and the event sent by hand.
 */
const apply = (field: HTMLTextAreaElement, edit: Edit) => {
  field.focus();
  field.setSelectionRange(edit.from, edit.to);
  const typed =
    edit.insert === ""
      ? edit.from === edit.to || document.execCommand?.("delete")
      : document.execCommand?.("insertText", false, edit.insert);
  if (typed !== true) {
    field.setRangeText(edit.insert, edit.from, edit.to, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(edit.start, edit.end);
};

interface Tool {
  readonly format: Format;
  readonly label: string;
  readonly icon: typeof Bold;
  readonly key?: ShortcutId;
}

const GROUPS: readonly (readonly Tool[])[] = [
  [
    { format: "heading", label: "Heading", icon: Heading },
    { format: "bold", label: "Bold", icon: Bold, key: "bold" },
    { format: "italic", label: "Italic", icon: Italic, key: "italic" },
    { format: "strike", label: "Strikethrough", icon: Strikethrough },
  ],
  [
    { format: "quote", label: "Quote", icon: TextQuote },
    { format: "code", label: "Code", icon: Code },
    { format: "link", label: "Link", icon: Link, key: "link" },
  ],
  [
    { format: "bullets", label: "Bulleted list", icon: List },
    { format: "numbers", label: "Numbered list", icon: ListOrdered },
    { format: "tasks", label: "Task list", icon: ListTodo },
  ],
];

const KEYED = GROUPS.flat().flatMap((tool) =>
  tool.key === undefined ? [] : [{ format: tool.format, key: tool.key }],
);

const ToolButton = ({
  label,
  keyHint,
  onClick,
  children,
}: {
  readonly label: string;
  readonly keyHint?: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Toolbar.Button
          render={<Button variant="ghost" size="icon-xs" />}
          aria-label={label}
          // Keeps the field's selection: the edit acts on it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent shortcut={keyHint}>{label}</TooltipContent>
  </Tooltip>
);

export type MarkdownFieldProps = ComponentProps<typeof Textarea> & {
  readonly ref?: Ref<HTMLTextAreaElement>;
  /** The lines the comment is on, which Suggest change puts in a ```suggestion block. */
  readonly suggestion?: readonly string[] | null;
};

/** A comment's Markdown field, with GitHub's formatting tools above it. */
export const MarkdownField = ({
  ref,
  suggestion,
  onKeyDown,
  onPaste,
  ...props
}: MarkdownFieldProps) => {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const mac = isMac();
  const run = (make: (state: FieldState) => Edit | null) => {
    const element = field.current;
    if (element === null) return false;
    const edit = make(stateOf(element));
    if (edit === null) return false;
    apply(element, edit);
    return true;
  };
  const keyHint = (id: ShortcutId | undefined) => {
    const chord = id === undefined ? undefined : shortcut(id).chords[0];
    return chord === undefined ? undefined : chordKeys(chord, mac).join("");
  };

  return (
    <div className="flex flex-col rounded-md border border-input bg-background focus-within:border-ring">
      <Toolbar.Root
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b px-1 py-0.5"
      >
        {GROUPS.map((group, at) => (
          <Toolbar.Group key={group[0]?.format} className="flex items-center gap-0.5">
            {at > 0 && <Toolbar.Separator className="mx-1 h-4 w-px bg-border" />}
            {group.map((tool) => (
              <ToolButton
                key={tool.format}
                label={tool.label}
                keyHint={keyHint(tool.key)}
                onClick={() => run((state) => formatEdit(state, tool.format))}
              >
                <tool.icon aria-hidden="true" />
              </ToolButton>
            ))}
          </Toolbar.Group>
        ))}
        {suggestion != null && (
          <>
            <Toolbar.Separator className="mx-1 h-4 w-px bg-border" />
            <Toolbar.Button
              render={<Button variant="ghost" size="xs" />}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run((state) => suggestionEdit(state, suggestion))}
            >
              <FileDiff aria-hidden="true" />
              Suggest change
            </Toolbar.Button>
          </>
        )}
      </Toolbar.Root>
      <Textarea
        {...props}
        ref={(element) => {
          field.current = element;
          if (typeof ref === "function") ref(element);
          else if (ref != null) ref.current = element;
        }}
        className="rounded-t-none border-0 focus-visible:outline-none"
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
            if (run(enterEdit)) event.preventDefault();
            return;
          }
          const tool = KEYED.find((entry) =>
            shortcut(entry.key).chords.some((chord) => matchesChord(event, chord, mac)),
          );
          if (tool === undefined) return;
          event.preventDefault();
          run((state) => formatEdit(state, tool.format));
        }}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          const pasted = event.clipboardData.getData("text/plain");
          if (run((state) => pasteEdit(state, pasted))) event.preventDefault();
        }}
      />
    </div>
  );
};
