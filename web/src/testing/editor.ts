import { act, fireEvent, waitFor } from "@testing-library/react";

// Typing into a comment field the way a browser does: each character goes into the text at the
// caret, and ProseMirror reads the change from the page, as it does from a keyboard. user-event's
// own typing keeps a caret of its own that ProseMirror doesn't follow in jsdom.

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/**
 * The field once its editor has taken it over: until the editor's chunk is in, the field is plain
 * text. Returns the field, for `await editorIn(await screen.findByRole("textbox", …))`.
 */
export const editorIn = async (field: HTMLElement): Promise<HTMLElement> => {
  await waitFor(() => {
    if (!field.classList.contains("ProseMirror"))
      throw new Error("The field's editor isn't in yet");
  });
  return field;
};

const focus = async (editor: HTMLElement) => {
  await editorIn(editor);
  if (document.activeElement === editor) return;
  act(() => editor.focus());
  await settle();
};

const insertAtCaret = (editor: HTMLElement, char: string) => {
  const selection = document.getSelection();
  const node = selection?.focusNode ?? null;
  const offset = selection?.focusOffset ?? 0;
  if (selection === null || node === null || !editor.contains(node)) {
    throw new Error("The caret isn't in the field");
  }
  if (node instanceof Text) {
    node.insertData(offset, char);
    selection.collapse(node, offset + char.length);
    return;
  }
  const text = document.createTextNode(char);
  node.insertBefore(text, node.childNodes[offset] ?? null);
  selection.collapse(text, char.length);
};

/** Types `text` at the field's caret; `\n` is Enter. The field has the focus first. */
export const typeInField = async (editor: HTMLElement, text: string) => {
  await focus(editor);
  for (const char of text) {
    if (char === "\n") fireEvent.keyDown(editor, { key: "Enter" });
    else insertAtCaret(editor, char);
    await settle();
  }
};

/** Presses a key in the field: `ctrlKey` is the platform's modifier in jsdom, which isn't macOS. */
export const pressInField = async (editor: HTMLElement, init: KeyboardEventInit) => {
  await focus(editor);
  fireEvent.keyDown(editor, init);
  await settle();
};

/** Selects `text` in the field, the first time it's there, as a drag over it would. */
export const selectInField = async (editor: HTMLElement, text: string) => {
  await focus(editor);
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(text) ?? -1;
    if (at === -1) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await settle();
    return;
  }
  throw new Error(`No "${text}" in the field`);
};

/** Pastes into the field what a clipboard holds, by type: `text/plain`, `text/html`. */
export const pasteInField = async (editor: HTMLElement, data: Readonly<Record<string, string>>) => {
  await focus(editor);
  const clipboardData = {
    getData: (type: string) => data[type] ?? "",
    types: Object.keys(data),
    files: [],
    items: [],
  };
  fireEvent.paste(editor, { clipboardData });
  await settle();
};
