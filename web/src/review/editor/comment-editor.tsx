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
import { type Node, DOMParser as SchemaParser, Slice } from "prosemirror-model";
import { EditorState, type Plugin, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { readBody, type Span, type WrittenBlock } from "../../../../src/domain/review/index.ts";
import { chordKeys, isMac, matchesChord, type ShortcutId, shortcut } from "../../lib/keymap.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { Input } from "../../ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx";
import { tableOf } from "./clipboard-table.ts";
import {
  editingKeys,
  endOf,
  formatCommand,
  hasSuggestion,
  insertQuote,
  insertSuggestion,
  isActive,
  linkHref,
  markdownRules,
  setLink,
  URL_PATTERN,
} from "./commands.ts";
import { bodyOf, fragmentOf, openBody } from "./document.ts";
import { type CommentFieldProps, FIELD_BOX } from "./field-props.ts";
import { FORMAT_GROUPS, FORMATS, type Format } from "./formats.ts";
import type { SuggestTool } from "./host-comments.ts";
import { nodes, schema } from "./schema.ts";
import { SuggestionView } from "./suggestion-view.ts";

interface Tool {
  readonly label: string;
  readonly icon: typeof Bold;
  readonly key?: ShortcutId;
}

const TOOLS: Readonly<Record<Format, Tool>> = {
  heading: { label: "Heading", icon: Heading },
  bold: { label: "Bold", icon: Bold, key: "bold" },
  italic: { label: "Italic", icon: Italic, key: "italic" },
  strike: { label: "Strikethrough", icon: Strikethrough },
  quote: { label: "Quote", icon: TextQuote },
  code: { label: "Code", icon: Code },
  link: { label: "Link", icon: Link, key: "link" },
  bullets: { label: "Bulleted list", icon: List },
  numbers: { label: "Numbered list", icon: ListOrdered },
  tasks: { label: "Task list", icon: ListTodo },
};

/** The formats with a key of their own, which works in the field when its host has the format. */
const KEYED: readonly ("bold" | "italic" | "link")[] = ["bold", "italic", "link"];

/** Keeps the field's selection, and the focus in it: a button acts on the selection. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const SEPARATOR = "mx-1 h-4 w-px bg-border";

const keyHint = (id: ShortcutId | undefined, mac: boolean) => {
  const chord = id === undefined ? undefined : shortcut(id).chords[0];
  return chord === undefined ? undefined : chordKeys(chord, mac).join("");
};

const ToolButton = ({
  label,
  hint,
  pressed,
  disabled,
  onClick,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly pressed: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Toolbar.Button
          render={<Button variant="ghost" size="icon-xs" className="aria-pressed:bg-muted" />}
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onMouseDown={keepFocus}
          onClick={onClick}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent shortcut={hint}>{label}</TooltipContent>
  </Tooltip>
);

/** Why Suggest change is off with a suggestion in the comment already. */
const ONE_SUGGESTION = "The comment has a suggestion already";

const SuggestButton = ({
  tool,
  present,
  disabled,
  onSuggest,
}: {
  readonly tool: SuggestTool;
  readonly present: boolean;
  readonly disabled: boolean;
  readonly onSuggest: (lines: readonly string[]) => void;
}) => {
  const why = useId();
  const off = tool.lines === null ? tool.off : present ? ONE_SUGGESTION : null;
  const button = (
    <Toolbar.Button
      render={<Button variant="ghost" size="xs" />}
      disabled={disabled || off !== null}
      aria-describedby={off === null ? undefined : why}
      onMouseDown={keepFocus}
      onClick={() => {
        if (tool.lines !== null) onSuggest(tool.lines);
      }}
    >
      <FileDiff aria-hidden="true" />
      Suggest change
    </Toolbar.Button>
  );
  if (off === null) return button;
  return (
    <>
      <span id={why} className="sr-only">
        {off}
      </span>
      <Tooltip>
        <TooltipTrigger render={button} />
        <TooltipContent>{off}</TooltipContent>
      </Tooltip>
    </>
  );
};

/** The link's URL, asked for by Link and ⌘K, over the field. */
const LinkForm = ({
  href,
  onLink,
}: {
  readonly href: string | null;
  readonly onLink: (href: string | null) => void;
}) => {
  const [url, setUrl] = useState(href ?? "");
  const id = useId();
  const valid = URL_PATTERN.test(url.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) onLink(url.trim());
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <label htmlFor={id} className="text-caption text-muted-foreground">
        URL
      </label>
      <Input
        id={id}
        value={url}
        placeholder="https://"
        aria-invalid={url.trim() !== "" && !valid ? true : undefined}
        onChange={(event) => setUrl(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        {href !== null && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onLink(null)}>
            Remove link
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!valid}>
          {href === null ? "Add link" : "Save link"}
        </Button>
      </div>
    </form>
  );
};

/** Text a paste would bring in through the schema with more than plain lines: a page's or a doc's. */
const richSlice = (html: string): Slice | null => {
  const page = new DOMParser().parseFromString(html, "text/html");
  const slice = SchemaParser.fromSchema(schema).parseSlice(page.body);
  let rich = false;
  slice.content.descendants((node) => {
    if (node.marks.length > 0 || (!node.isText && node.type !== nodes.paragraph)) rich = true;
    return !rich;
  });
  return rich ? slice : null;
};

/** Pasted Markdown's blocks: a suggestion pasted is its Markdown, since the field has one block of its own. */
const pastedBlocks = (text: string, nested: boolean): WrittenBlock[] =>
  readBody(text, "pasted").map((block): WrittenBlock => {
    if (block.kind === "suggestion") {
      return { kind: "raw", source: `\`\`\`suggestion\n${block.lines.join("\n")}\n\`\`\`` };
    }
    // Inside a quote or a list there's no raw block, so its Markdown is text there.
    if (block.kind === "raw" && nested) {
      return { kind: "paragraph", spans: [{ kind: "text", text: block.source }] };
    }
    return block;
  });

const tableNode = (rows: readonly (readonly string[])[]): Node => {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const cells = (row: readonly string[]) =>
    Array.from({ length: width }, (_, at) => {
      const text = (row[at] ?? "").replace(/\s+/g, " ").trim();
      const spans: Span[] = text === "" ? [] : [{ kind: "text", text }];
      return spans;
    });
  const [head = [], ...body] = rows;
  return nodes.table.create({
    align: Array.from({ length: width }, () => null),
    head: cells(head),
    rows: body.map(cells),
  });
};

/**
 * The editable area: it keeps the comment's spaces and line breaks, as ProseMirror needs, and its
 * focus outline is inside the box the toolbar shares.
 */
const EDITABLE = cn(
  "flex min-h-14 flex-col gap-2 rounded-b-md px-2.5 py-2 text-ui break-words whitespace-pre-wrap",
  "focus-visible:-outline-offset-2",
  "[&_.ProseMirror-selectednode]:outline-2 [&_.ProseMirror-selectednode]:outline-ring",
);

/**
 * Focuses the field with the browser's caret where the editor's selection is. After a block goes
 * in before the caret's line, Chrome types at the caret it had though the page's selection reads
 * right, and ProseMirror, finding that selection right, sets nothing: cleared, it's set afresh.
 */
const caretTo = (view: EditorView) => {
  view.dom.ownerDocument.getSelection()?.removeAllRanges();
  view.focus();
};

/** The field in view, as a textarea's focus brings it: ProseMirror focuses without scrolling. */
const inView = (view: EditorView) => view.dom.scrollIntoView?.({ block: "nearest" });

const stateFor = (body: string, plugins: readonly Plugin[]) =>
  EditorState.create({ doc: openBody(body), plugins: [...plugins] });

/**
 * A comment's field: the comment shown as it will read, its Markdown written by `writeBody`. The
 * toolbar both hosts' boxes share is one Tab stop with arrow keys inside, and its buttons never
 * take the focus; each shows pressed where the selection has its format.
 */
const CommentEditor = ({
  ref,
  value,
  onChange,
  "aria-label": label,
  "aria-invalid": invalid,
  placeholder,
  disabled = false,
  autoFocus = false,
  formats = FORMATS,
  suggest,
  onSubmitShortcut,
  onCancel,
  className,
}: CommentFieldProps) => {
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  const [linking, setLinking] = useState(false);
  const written = useRef(value);
  const mac = isMac();
  // The view's handlers read these as they are when they run, not as they were when it was made.
  const latest = useRef({
    onChange,
    onSubmitShortcut,
    onCancel,
    formats,
    label,
    invalid,
    placeholder,
    disabled,
  });
  latest.current = {
    onChange,
    onSubmitShortcut,
    onCancel,
    formats,
    label,
    invalid,
    placeholder,
    disabled,
  };
  const removed = useRef<readonly string[] | null>(null);
  removed.current = suggest?.lines ?? null;

  const offered = new Set(formats);
  const formatsKey = formats.join(",");
  const plugins = useRef<readonly Plugin[]>([]);

  const run = (command: (state: EditorState, dispatch: EditorView["dispatch"]) => boolean) => {
    const current = view.current;
    if (current === null || disabled) return false;
    const done = command(current.state, current.dispatch);
    caretTo(current);
    return done;
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the view is made once; its handlers read `latest`.
  useLayoutEffect(() => {
    const element = mount.current;
    if (element === null) return;
    plugins.current = [
      markdownRules(latest.current.formats),
      ...editingKeys(latest.current.formats),
    ];
    const made: EditorView = new EditorView(element, {
      state: stateFor(written.current, plugins.current),
      nodeViews: {
        suggestion: (node) => new SuggestionView(node, removed.current),
      },
      // A text box to a screen reader, labelled as the textarea was.
      attributes: () => {
        const { label: name, invalid: wrong, placeholder: hint } = latest.current;
        return {
          role: "textbox",
          "aria-multiline": "true",
          "data-slot": "comment-editor",
          class: EDITABLE,
          ...(name === undefined ? {} : { "aria-label": name }),
          ...(wrong === true ? { "aria-invalid": "true" } : {}),
          ...(hint === undefined ? {} : { "aria-placeholder": hint }),
          ...(latest.current.disabled ? { "aria-disabled": "true" } : {}),
          // A dialog opened with the editor already loaded focuses it first, as it did the textarea.
          ...(autoFocus ? { "data-autofocus": "" } : {}),
        };
      },
      dispatchTransaction: (tr) => {
        const next = made.state.apply(tr);
        made.updateState(next);
        setState(next);
        if (!tr.docChanged) return;
        const body = bodyOf(next.doc);
        if (body === written.current) return;
        written.current = body;
        latest.current.onChange(body);
      },
      handleKeyDown: (_view, event) => {
        if (event.isComposing) return false;
        const { onSubmitShortcut: submit, onCancel: cancel } = latest.current;
        if (cancel !== undefined && event.key === "Escape") {
          // Not to the page's own Esc as well.
          event.stopPropagation();
          cancel();
          return true;
        }
        if (submit !== undefined && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          submit();
          return true;
        }
        const on = new Set(latest.current.formats);
        const key = KEYED.find(
          (format) =>
            on.has(format) &&
            shortcut(format).chords.some((chord) => matchesChord(event, chord, isMac())),
        );
        if (key === undefined) return false;
        if (key === "link") setLinking(true);
        else formatCommand(key)(made.state, made.dispatch);
        return true;
      },
      handlePaste: (current, event) => {
        const data = event.clipboardData;
        const { $from, empty } = current.state.selection;
        if (data === null || $from.parent.type.spec.code === true) return false;
        const html = data.getData("text/html");
        const text = data.getData("text/plain");
        // The field's own copies carry their structure: ProseMirror reads them.
        if (html.includes("data-pm-slice")) return false;
        const rows = tableOf(html);
        if (rows !== null) {
          const tr = current.state.tr.replaceSelectionWith(tableNode(rows));
          // A line after a table at the end, to go on writing under it.
          if (tr.doc.lastChild?.type === nodes.table) {
            tr.insert(tr.doc.content.size, nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1));
          }
          current.dispatch(tr.scrollIntoView());
          return true;
        }
        const url = text.trim();
        if (!empty && URL_PATTERN.test(url) && $from.sameParent(current.state.selection.$to)) {
          return setLink(url)(current.state, current.dispatch);
        }
        const rich = html === "" ? null : richSlice(html);
        if (rich !== null) {
          current.dispatch(current.state.tr.replaceSelection(rich).scrollIntoView());
          return true;
        }
        if (text === "") return false;
        const fragment = fragmentOf(pastedBlocks(text, $from.depth > 1));
        current.dispatch(
          current.state.tr.replaceSelection(Slice.maxOpen(fragment)).scrollIntoView(),
        );
        return true;
      },
      clipboardTextSerializer: (slice) => {
        const [first] = slice.content.content;
        const content = first?.isInline
          ? nodes.paragraph.create(null, slice.content)
          : slice.content;
        try {
          return bodyOf(nodes.doc.create(null, content));
        } catch {
          return slice.content.textBetween(0, slice.content.size, "\n\n");
        }
      },
      handleDOMEvents: {
        mousedown: (current, event) => {
          const box =
            event.target instanceof Element ? event.target.closest("[data-task-box]") : null;
          if (box === null || !current.editable) return false;
          event.preventDefault();
          const $pos = current.state.doc.resolve(current.posAtDOM(box, 0));
          for (let depth = $pos.depth; depth > 0; depth -= 1) {
            const item = $pos.node(depth);
            if (item.type !== nodes.list_item) continue;
            current.dispatch(
              current.state.tr.setNodeMarkup($pos.before(depth), null, {
                checked: item.attrs.checked !== true,
              }),
            );
            return true;
          }
          return false;
        },
      },
    });
    view.current = made;
    setState(made.state);
    if (autoFocus) {
      made.dispatch(made.state.tr.setSelection(endOf(made.state.doc)));
      made.focus();
      inView(made);
    }
    return () => {
      made.destroy();
      view.current = null;
    };
  }, []);

  // The host's formats decide the rules and keys; a change of host is a new set of them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `formatsKey` stands for the formats.
  useEffect(() => {
    const current = view.current;
    if (current === null || plugins.current.length === 0) return;
    plugins.current = [markdownRules(formats), ...editingKeys(formats)];
    current.updateState(current.state.reconfigure({ plugins: [...plugins.current] }));
  }, [formatsKey]);

  // A value from outside, such as an empty field after sending, is a new document; one the field
  // wrote itself, or the one it opened with, isn't.
  const given = useRef(value);
  useEffect(() => {
    const current = view.current;
    if (current === null || value === given.current) return;
    given.current = value;
    if (value === written.current) return;
    written.current = value;
    const next = stateFor(value, plugins.current);
    current.updateState(next);
    setState(next);
  }, [value]);

  // Its attributes read `disabled` again as the view updates.
  useEffect(() => {
    view.current?.setProps({ editable: () => !disabled });
  }, [disabled]);

  // The attributes read the latest name and state when the view updates.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what the attributes read.
  useEffect(() => {
    view.current?.setProps({});
  }, [label, invalid, placeholder]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        const current = view.current;
        if (current === null) return;
        current.dispatch(current.state.tr.setSelection(endOf(current.state.doc)));
        caretTo(current);
        inView(current);
      },
      quote: (text: string) => {
        const current = view.current;
        if (current === null) return;
        insertQuote(text)(current.state, current.dispatch);
        caretTo(current);
      },
    }),
    [],
  );

  const groups = FORMAT_GROUPS.map((group) => group.filter((format) => offered.has(format))).filter(
    (group) => group.length > 0,
  );
  const empty =
    state !== null &&
    state.doc.childCount === 1 &&
    state.doc.firstChild?.type === nodes.paragraph &&
    state.doc.firstChild.content.size === 0;
  const holdsSuggestion = state !== null && hasSuggestion(state);
  const href = state === null ? null : linkHref(state);
  const pressed = (format: Format) => state !== null && isActive(state, format);

  return (
    <div
      data-slot="comment-field"
      className={cn(FIELD_BOX, "has-aria-invalid:border-destructive", className)}
    >
      <Toolbar.Root
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b px-1 py-0.5"
      >
        {groups.map((group, at) => (
          <Toolbar.Group key={group[0]} className="flex items-center gap-0.5">
            {at > 0 && <Toolbar.Separator className={SEPARATOR} />}
            {group.map((format) => {
              const tool = TOOLS[format];
              const icon = <tool.icon aria-hidden="true" />;
              if (format === "link") {
                return (
                  <Popover key={format} open={linking} onOpenChange={setLinking}>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <PopoverTrigger
                            render={
                              <Toolbar.Button
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon-xs"
                                    className="aria-pressed:bg-muted"
                                  />
                                }
                                aria-label={tool.label}
                                aria-pressed={pressed(format)}
                                disabled={disabled}
                                onMouseDown={keepFocus}
                              />
                            }
                          />
                        }
                      >
                        {icon}
                      </TooltipTrigger>
                      <TooltipContent shortcut={keyHint(tool.key, mac)}>
                        {tool.label}
                      </TooltipContent>
                    </Tooltip>
                    <PopoverContent
                      align="start"
                      finalFocus={mount}
                      onKeyDown={(event) => {
                        // Esc closes the link's field, not the comment.
                        if (event.key === "Escape") event.stopPropagation();
                      }}
                    >
                      <LinkForm
                        href={href}
                        onLink={(url) => {
                          setLinking(false);
                          run(setLink(url));
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                );
              }
              return (
                <ToolButton
                  key={format}
                  label={tool.label}
                  hint={keyHint(tool.key, mac)}
                  pressed={pressed(format)}
                  disabled={disabled}
                  onClick={() => run(formatCommand(format))}
                >
                  {icon}
                </ToolButton>
              );
            })}
          </Toolbar.Group>
        ))}
        {suggest !== undefined && (
          <>
            <Toolbar.Separator className={SEPARATOR} />
            <SuggestButton
              tool={suggest}
              present={holdsSuggestion}
              disabled={disabled}
              onSuggest={(lines) => run(insertSuggestion(lines))}
            />
          </>
        )}
      </Toolbar.Root>
      <div className="relative min-w-0">
        {empty && placeholder !== undefined && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 left-2.5 text-ui text-muted-foreground"
          >
            {placeholder}
          </span>
        )}
        {/* Off while a reply posts: its text stays readable, and quieter, not faded. */}
        <div
          ref={mount}
          className={cn("min-w-0", disabled && "cursor-not-allowed text-muted-foreground")}
        />
      </div>
    </div>
  );
};

export default CommentEditor;
