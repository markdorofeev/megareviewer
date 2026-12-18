import type { ThreadFixCheck } from "../../../../contracts/index.ts";
import type { CodeFacts, ReviewThread, ThreadId } from "../../../../src/domain/review/index.ts";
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
 * Above Since your review's code, the threads the reviewer started before their last review,
 * unresolved first: each its first words, its replies and its state. A row goes to the thread on
 * its lines, with its fix check: what the code shows since, and Claude's verdict.
 */
export const YourComments = ({
  threads,
  fixes,
  onOpen,
}: {
  readonly threads: readonly ReviewThread[];
  readonly fixes: ReadonlyMap<ThreadId, ThreadFixCheck>;
  readonly onOpen: (thread: ReviewThread) => void;
}) =>
  threads.length === 0 ? null : (
    <section
      aria-labelledby="your-comments"
      data-slot="your-comments"
      className="flex flex-col rounded-lg border bg-card"
    >
      <h2
        id="your-comments"
        className="px-3 pt-2 pb-1 text-caption font-medium text-muted-foreground"
      >
        Your comments
      </h2>
      <ul className="flex flex-col">
        {threads.map((thread) => {
          const replies = thread.comments.length - 1;
          const fix = fixes.get(thread.id);
          return (
            <li key={thread.id} className="border-t first:border-t-0">
              <button
                type="button"
                data-slot="your-comment"
                className="flex min-h-9 w-full items-center gap-3 px-3 py-1.5 text-left text-ui hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                onClick={() => onOpen(thread)}
              >
                <span className="min-w-0 flex-1 truncate">{firstWords(thread)}</span>
                <span className="shrink-0 font-mono text-code-compact text-muted-foreground">
                  {thread.path.split("/").at(-1)}
                </span>
                {fix !== undefined && <Facts facts={fix.facts} />}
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
            </li>
          );
        })}
      </ul>
    </section>
  );
