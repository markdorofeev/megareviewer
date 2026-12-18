import { type ComponentProps, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils.ts";

/**
 * An option on a track: the track's muted text, the foreground's when it's the one chosen, and no
 * fill, ring or shadow of its own, since the thumb under it is the choice. Merged over `Toggle`'s.
 */
export const THUMB_OPTION =
  "relative z-10 h-7 rounded-md px-2.5 text-body font-medium text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:shadow-none aria-pressed:ring-0";

interface Box {
  readonly left: number;
  readonly width: number;
}

/**
 * A segmented control as a track with a thumb: a muted track, and under the option chosen a card
 * colored thumb with a small shadow and a 3:1 ring, which slides to the next one chosen in the
 * base duration, and not at all with reduced motion, where the duration tokens are 0. The thumb
 * follows whichever button in it is `aria-pressed`, so its options are ordinary toggles.
 */
export const ThumbTrack = ({
  legend,
  slot,
  className,
  children,
  ...rest
}: {
  readonly legend: string;
  readonly slot: string;
  readonly className?: string;
  readonly children: ReactNode;
} & Omit<ComponentProps<"fieldset">, "children" | "className">) => {
  const track = useRef<HTMLFieldSetElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  // It slides only between two places: on the first, it's put there.
  const [placed, setPlaced] = useState(false);
  useLayoutEffect(() => {
    const element = track.current;
    if (element === null) return;
    const measure = () => {
      const chosen = element.querySelector<HTMLElement>('[aria-pressed="true"]');
      setBox((previous) => {
        const next =
          chosen === null ? null : { left: chosen.offsetLeft, width: chosen.offsetWidth };
        return previous?.left === next?.left && previous?.width === next?.width ? previous : next;
      });
    };
    measure();
    const changes = new MutationObserver(measure);
    changes.observe(element, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed"],
    });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    sizes?.observe(element);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (box !== null && !placed) requestAnimationFrame(() => setPlaced(true));
  }, [box, placed]);
  return (
    <fieldset
      ref={track}
      data-slot={slot}
      className={cn(
        "relative flex shrink-0 items-center gap-0.5 rounded-lg bg-muted p-0.75",
        className,
      )}
      {...rest}
    >
      <legend className="sr-only">{legend}</legend>
      {box !== null && (
        <span
          aria-hidden="true"
          data-slot="thumb"
          className={cn(
            "absolute top-0.75 bottom-0.75 rounded-md bg-card shadow-sm ring-1 ring-muted-foreground",
            placed && "transition-[left,width] duration-(--duration-base) ease-standard",
          )}
          style={{ left: box.left, width: box.width }}
        />
      )}
      {children}
    </fieldset>
  );
};
