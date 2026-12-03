import { TextQuote } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../ui/button.tsx";

/** Between the button and the end of the selection. */
const GAP = 4;

interface Selected {
  readonly text: string;
  readonly range: Range;
}

/**
 * A Quote button at the end of text selected in a thread's comments, which quotes it in the reply.
 * For the pointer alone, as the code's Comment button is: copying into the reply is the keyboard's
 * way to the same.
 */
export const SelectionQuote = ({
  within,
  onQuote,
}: {
  /** The comments: a selection elsewhere, or reaching outside them, gets no button. */
  readonly within: RefObject<HTMLElement | null>;
  readonly onQuote: (text: string) => void;
}) => {
  const [selected, setSelected] = useState<Selected | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let pressed = false;
    const read = () => {
      if (pressed) return;
      const selection = window.getSelection();
      const box = within.current;
      if (selection === null || selection.isCollapsed || selection.rangeCount === 0 || !box) {
        setSelected(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      const inside =
        box.contains(range.startContainer) &&
        box.contains(range.endContainer) &&
        !(
          document.activeElement instanceof HTMLElement &&
          document.activeElement.isContentEditable &&
          box.contains(document.activeElement)
        );
      setSelected(inside && text.trim() !== "" ? { text, range: range.cloneRange() } : null);
    };
    const press = (event: PointerEvent) => {
      if (event.target instanceof Node && button.current?.contains(event.target) === true) return;
      if (event.button !== 0) return;
      pressed = true;
      setSelected(null);
    };
    const release = () => {
      if (!pressed) return;
      pressed = false;
      // A click in the selection collapses it only after the pointer's event.
      window.setTimeout(read);
    };
    document.addEventListener("selectionchange", read);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      document.removeEventListener("selectionchange", read);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, [within]);

  useLayoutEffect(() => {
    const shown = button.current;
    if (selected === null || shown === null) return;
    const put = () => {
      // jsdom's ranges have no rects.
      if (!("getClientRects" in selected.range)) return;
      const end = [...selected.range.getClientRects()].at(-1);
      if (end === undefined) return;
      const right = document.documentElement.clientWidth - shown.offsetWidth;
      shown.style.left = `${Math.max(0, Math.min(end.right, right))}px`;
      const below = end.bottom + GAP;
      shown.style.top = `${below + shown.offsetHeight <= window.innerHeight ? below : end.top - GAP - shown.offsetHeight}px`;
      shown.style.visibility = "visible";
    };
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setSelected(null);
    };
    put();
    window.addEventListener("scroll", put, { capture: true, passive: true });
    window.addEventListener("resize", put);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("scroll", put, true);
      window.removeEventListener("resize", put);
      window.removeEventListener("keydown", close, true);
    };
  }, [selected]);

  if (selected === null) return null;
  return createPortal(
    <Button
      ref={button}
      variant="outline"
      size="sm"
      data-slot="selection-quote"
      aria-hidden="true"
      tabIndex={-1}
      className="invisible fixed z-30 shadow-md"
      // Keeps the selection until the click reads it.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        window.getSelection()?.removeAllRanges();
        setSelected(null);
        onQuote(selected.text);
      }}
    >
      <TextQuote />
      Quote
    </Button>,
    document.body,
  );
};
