import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ThreadFixCheck } from "../../../../contracts/index.ts";
import {
  type CodeFacts,
  fixCheckRank,
  type ReviewThread,
  type ThreadId,
} from "../../../../src/domain/review/index.ts";
import { FixMark } from "./FixMark.tsx";
import { firstWords } from "./since.ts";

/** What the code shows about a thread since the last review, in small grey words. */
export const Facts = ({ facts }: { readonly facts: CodeFacts }) =>
  !facts.touched && facts.tested === null ? null : (
    <span data-slot="fix-facts" className="flex shrink-0 gap-2 text-caption text-muted-foreground">
      {facts.touched && <span>touched</span>}
      {facts.tested !== null && (
        <span>
          tested in <code className="font-mono">{facts.tested.path.split("/").at(-1)}</code>
        </span>
      )}
    </span>
  );

/**
 * The threads in the order Your comments lists them: unchecked and failed first, then not
 * addressed, partly, unclear, explained and addressed; the order they came in within each.
 */
export const fixOrder = (
  threads: readonly ReviewThread[],
  fixes: ReadonlyMap<ThreadId, ThreadFixCheck>,
): readonly ThreadId[] =>
  threads
    .map((thread, at) => ({
      id: thread.id,
      at,
      rank: fixCheckRank(fixes.get(thread.id)?.check ?? null),
    }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ id }) => id);

/** The layout animation's base duration, in ms: 0 under reduced motion. */
const baseDuration = (): number =>
  Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--duration-base"),
  ) || 0;

/**
 * The rows' order, which follows the verdicts as they land without pulling the reviewer's eye:
 * rows move while the list is out of view or the pointer isn't on it, else once the pointer leaves,
 * each sliding from where it was in the base duration.
 */
const useSettledOrder = (wanted: readonly ThreadId[]) => {
  const list = useRef<HTMLUListElement>(null);
  const [order, setOrder] = useState(wanted);
  const [hovered, setHovered] = useState(false);
  const [inView, setInView] = useState(true);
  const before = useRef<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    const element = list.current;
    if (element === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) =>
      setInView(entry?.isIntersecting ?? true),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const same = wanted.length === order.length && wanted.every((id, at) => order[at] === id);
  const known = new Set(order);
  // A thread the list didn't have, or lost, isn't a move: the list follows it at once.
  const membersChanged = wanted.length !== order.length || wanted.some((id) => !known.has(id));
  const settle = !same && (membersChanged || !hovered || !inView);

  if (settle) {
    // Where each row was, for the slide from there.
    before.current = new Map(
      [...(list.current?.querySelectorAll<HTMLElement>("[data-thread-id]") ?? [])].map((row) => [
        row.dataset.threadId ?? "",
        row.getBoundingClientRect().top,
      ]),
    );
    setOrder(wanted);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: slides each time the order settles.
  useLayoutEffect(() => {
    const was = before.current;
    if (was.size === 0) return;
    before.current = new Map();
    const duration = baseDuration();
    if (duration === 0) return;
    for (const row of list.current?.querySelectorAll<HTMLElement>("[data-thread-id]") ?? []) {
      const from = was.get(row.dataset.threadId ?? "");
      const dy = from === undefined ? 0 : from - row.getBoundingClientRect().top;
      if (dy === 0 || typeof row.animate !== "function") continue;
      row.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
        duration,
        easing: getComputedStyle(document.documentElement).getPropertyValue("--ease-standard"),
      });
    }
  }, [order]);

  return {
    order: same || settle ? wanted : order,
    list,
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => setHovered(false),
  };
};

/**
 * Above Since your review's code, the threads the reviewer started before their last review: each
 * its first words, its file, its replies and its state, a row going to the thread on its lines,
 * with its fix check, Claude's verdict and what the code shows since. What needs the reviewer
 * comes first, and an addressed thread last.
 */
export const YourComments = ({
  threads,
  fixes,
  onOpen,
  onRetry,
}: {
  readonly threads: readonly ReviewThread[];
  readonly fixes: ReadonlyMap<ThreadId, ThreadFixCheck>;
  readonly onOpen: (thread: ReviewThread) => void;
  readonly onRetry?: (threadId: ThreadId) => void;
}) => {
  const { order, list, onPointerEnter, onPointerLeave } = useSettledOrder(fixOrder(threads, fixes));
  const heading = useId();
  if (threads.length === 0) return null;
  const byId = new Map(threads.map((thread) => [thread.id, thread] as const));
  return (
    <section
      aria-labelledby={heading}
      data-slot="your-comments"
      className="flex flex-col rounded-lg border bg-card"
    >
      <h2 id={heading} className="px-3 pt-2 pb-1 text-caption font-medium text-muted-foreground">
        Your comments
      </h2>
      <ul
        ref={list}
        className="flex flex-col"
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
      >
        {order.flatMap((id) => {
          const thread = byId.get(id);
          if (thread === undefined) return [];
          const replies = thread.comments.length - 1;
          const fix = fixes.get(thread.id);
          return [
            <li
              key={thread.id}
              data-thread-id={thread.id}
              className="flex items-center gap-2 border-t pr-3 first:border-t-0 hover:bg-muted"
            >
              <button
                type="button"
                data-slot="your-comment"
                className="flex min-h-9 min-w-0 flex-1 items-center gap-3 py-1.5 pl-3 text-left text-ui focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                onClick={() => onOpen(thread)}
              >
                <span className="min-w-0 flex-1 truncate">{firstWords(thread)}</span>
                <span className="shrink-0 font-mono text-code-compact text-muted-foreground">
                  {thread.path.split("/").at(-1)}
                </span>
                {replies > 0 && (
                  <span className="tabular shrink-0 text-caption text-muted-foreground">
                    {replies} {replies === 1 ? "reply" : "replies"}
                  </span>
                )}
                {thread.outdated && (
                  <span className="shrink-0 text-caption text-muted-foreground">Outdated</span>
                )}
                {thread.resolved ? (
                  <span className="shrink-0 text-caption text-review-approved">
                    <span aria-hidden="true">✓ </span>Resolved
                  </span>
                ) : (
                  <span className="shrink-0 text-caption text-muted-foreground">Unresolved</span>
                )}
              </button>
              {fix !== undefined && (
                <span data-slot="fix-check" className="flex shrink-0 items-center gap-2">
                  <FixMark
                    fix={fix}
                    {...(onRetry === undefined ? {} : { onRetry: () => onRetry(thread.id) })}
                  />
                  <Facts facts={fix.facts} />
                </span>
              )}
            </li>,
          ];
        })}
      </ul>
    </section>
  );
};
