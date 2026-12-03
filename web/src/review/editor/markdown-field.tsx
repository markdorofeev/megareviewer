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
import {
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useId,
  useRef,
} from "react";
import { chordKeys, isMac, matchesChord, type ShortcutId, shortcut } from "../../lib/keymap.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { Textarea } from "../../ui/textarea.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import { tableOf } from "./clipboard-table.ts";
import {
  type Edit,
  enterEdit,
  type FieldState,
  type Format,
  formatEdit,
  pasteEdit,
  suggestionEdit,
  tableEdit,
} from "./markdown-edits.ts";

const stateOf = (field: HTMLTextAreaElement): FieldState => ({
  text: field.value,
  start: field.selectionStart,
  end: field.selectionEnd,
});

/**
 * Makes the edit as typing would, so ⌘Z takes it back in one step and React hears an input event.
 * execCommand is deprecated and still the only way to keep the undo stack; jsdom has none, so
 * there the text is set and the event sent by hand.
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

/** Every format the toolbar has a button for, in its order. */
export const FORMATS: readonly Format[] = GROUPS.flat().map((tool) => tool.format);

/** A fence opening a suggestion, on a line of its own. */
const SUGGESTION_FENCE = /^ {0,3}`{3,}suggestion[ \t]*$/m;

/** Keeps the field's selection, and the focus in it: a button's edit acts on the selection. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const SEPARATOR = "mx-1 h-4 w-px bg-border";

const ToolButton = ({
  label,
  keyHint,
  disabled,
  onClick,
  children,
}: {
  readonly label: string;
  readonly keyHint?: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Toolbar.Button
          render={<Button variant="ghost" size="icon-xs" />}
          aria-label={label}
          disabled={disabled}
          onMouseDown={keepFocus}
          onClick={onClick}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent shortcut={keyHint}>{label}</TooltipContent>
  </Tooltip>
);

/**
 * Suggest change: the lines it puts in a ```suggestion block, or why it's off where the host would
 * apply the block to other lines than it shows.
 */
export type SuggestTool =
  | { readonly lines: readonly string[] }
  | { readonly lines: null; readonly off: string };

const SuggestButton = ({
  tool,
  disabled,
  onSuggest,
}: {
  readonly tool: SuggestTool;
  readonly disabled: boolean;
  readonly onSuggest: (lines: readonly string[]) => void;
}) => {
  const why = useId();
  const button = (
    <Toolbar.Button
      render={<Button variant="ghost" size="xs" />}
      disabled={disabled || tool.lines === null}
      aria-describedby={tool.lines === null ? why : undefined}
      onMouseDown={keepFocus}
      onClick={() => {
        if (tool.lines !== null) onSuggest(tool.lines);
      }}
    >
      <FileDiff aria-hidden="true" />
      Suggest change
    </Toolbar.Button>
  );
  if (tool.lines !== null) return button;
  return (
    <>
      <span id={why} className="sr-only">
        {tool.off}
      </span>
      <Tooltip>
        <TooltipTrigger render={button} />
        <TooltipContent>{tool.off}</TooltipContent>
      </Tooltip>
    </>
  );
};

export type MarkdownFieldProps = ComponentProps<typeof Textarea> & {
  readonly ref?: Ref<HTMLTextAreaElement>;
  /** The formats the PR's host renders as themselves; every one unless said. */
  readonly formats?: readonly Format[];
  /** Suggest change, where the page has the lines the comment is on; left out elsewhere. */
  readonly suggest?: SuggestTool;
};

/**
 * A comment's Markdown field, with the formatting tools both hosts' boxes share above it. The
 * toolbar is one Tab stop with arrow keys inside, and its buttons never take the focus.
 */
export const MarkdownField = ({
  ref,
  formats = FORMATS,
  suggest,
  className,
  disabled = false,
  onKeyDown,
  onPaste,
  ...props
}: MarkdownFieldProps) => {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const mac = isMac();
  const run = (make: (state: FieldState) => Edit | null) => {
    const element = field.current;
    if (element === null || element.disabled) return false;
    const edit = make(stateOf(element));
    if (edit === null) return false;
    apply(element, edit);
    return true;
  };
  const keyHint = (id: ShortcutId | undefined) => {
    const chord = id === undefined ? undefined : shortcut(id).chords[0];
    return chord === undefined ? undefined : chordKeys(chord, mac).join("");
  };
  const offered = new Set(formats);
  const groups = GROUPS.map((group) => group.filter((tool) => offered.has(tool.format))).filter(
    (group) => group.length > 0,
  );
  const keyed = groups
    .flat()
    .flatMap((tool) => (tool.key === undefined ? [] : [{ format: tool.format, key: tool.key }]));
  // Its lines are code whose spaces matter, so they line up as in the diff.
  const holdsCode = SUGGESTION_FENCE.test(String(props.value ?? ""));

  return (
    <div
      data-slot="markdown-field"
      className={cn(
        "flex min-w-0 flex-col rounded-md border border-input bg-background",
        "has-aria-invalid:border-destructive",
        className,
      )}
    >
      <Toolbar.Root
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b px-1 py-0.5"
      >
        {groups.map((group, at) => (
          <Toolbar.Group key={group[0]?.format} className="flex items-center gap-0.5">
            {at > 0 && <Toolbar.Separator className={SEPARATOR} />}
            {group.map((tool) => (
              <ToolButton
                key={tool.format}
                label={tool.label}
                keyHint={keyHint(tool.key)}
                disabled={disabled}
                onClick={() => run((state) => formatEdit(state, tool.format))}
              >
                <tool.icon aria-hidden="true" />
              </ToolButton>
            ))}
          </Toolbar.Group>
        ))}
        {suggest !== undefined && (
          <>
            <Toolbar.Separator className={SEPARATOR} />
            <SuggestButton
              tool={suggest}
              disabled={disabled}
              onSuggest={(lines) => run((state) => suggestionEdit(state, lines))}
            />
          </>
        )}
      </Toolbar.Root>
      <Textarea
        {...props}
        disabled={disabled}
        ref={(element) => {
          field.current = element;
          if (typeof ref === "function") ref(element);
          else if (ref != null) ref.current = element;
        }}
        className={cn(
          // Inside the box, which the toolbar shares.
          "min-h-14 rounded-t-none border-0 focus-visible:-outline-offset-2 aria-invalid:ring-0",
          holdsCode && "font-mono text-code",
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
            if (run(enterEdit)) event.preventDefault();
            return;
          }
          const tool = keyed.find((entry) =>
            shortcut(entry.key).chords.some((chord) => matchesChord(event, chord, mac)),
          );
          if (tool === undefined) return;
          event.preventDefault();
          run((state) => formatEdit(state, tool.format));
        }}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          const rows = tableOf(event.clipboardData.getData("text/html"));
          const pasted = event.clipboardData.getData("text/plain");
          const made = run((state) =>
            rows === null ? pasteEdit(state, pasted) : tableEdit(state, rows),
          );
          if (made) event.preventDefault();
        }}
      />
    </div>
  );
};
