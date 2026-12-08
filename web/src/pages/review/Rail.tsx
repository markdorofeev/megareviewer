import { type ReactNode, useRef } from "react";
import { cn, cssVars } from "../../lib/utils.ts";
import { useStoredState } from "./storage.ts";

const MIN_WIDTH = 200;
const MAX_WIDTH = 560;
/** 17rem, the rail's width before it could be dragged. */
const DEFAULT_WIDTH = 272;
const KEY_STEP = 16;

const clamp = (width: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));

const parseWidth = (stored: unknown): number | undefined =>
  typeof stored === "number" && Number.isFinite(stored) ? clamp(stored) : undefined;

/** The rail's width in px, remembered on this machine, and the grid's style that sets it. */
export const useRailWidth = () => {
  const [width, setWidth] = useStoredState("railWidth", DEFAULT_WIDTH, parseWidth);
  const style = cssVars({ "--rail-w": `${width}px` });
  return { width, style, resize: (next: number) => setWidth(() => clamp(next)) };
};

/** The rail beside the code, holding the tree of files; its right edge drags to resize it. */
export const Rail = ({
  children,
  width,
  onResize,
}: {
  readonly children: ReactNode;
  readonly width: number;
  readonly onResize: (width: number) => void;
}) => {
  const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
  return (
    <aside
      id="review-tree-rail"
      aria-label="Files"
      // Padded on both sides so the focus outlines aren't clipped, and pulled left by the same
      // amount so its contents line up with the page's. It sits under the review bar.
      className="sticky top-[var(--review-bar-h,0px)] -ml-1 flex h-[calc(100vh-var(--review-bar-h,0px))] min-h-0 flex-col gap-2 self-start overflow-hidden p-1"
    >
      {children}
      {/* biome-ignore lint/a11y/useSemanticElements: a focusable separator, which <hr> can't be. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize files"
        aria-controls="review-tree-rail"
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width };
        }}
        onPointerMove={(event) => {
          if (drag.current !== null) onResize(drag.current.width + event.clientX - drag.current.x);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          onResize(width + step);
        }}
        className={cn(
          "absolute inset-y-0 right-0 w-1.5 cursor-col-resize touch-none max-lg:hidden",
          "after:absolute after:inset-y-0 after:right-0 after:w-px after:transition-colors after:duration-(--duration-fast)",
          "hover:after:bg-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        )}
      />
    </aside>
  );
};
