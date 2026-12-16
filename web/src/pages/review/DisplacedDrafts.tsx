import { useState } from "react";
import {
  composeBody,
  type DisplacedDraft,
  parseBody,
} from "../../../../src/domain/review/index.ts";
import {
  CodeBlock,
  CommentCard,
  languageOf,
  SuggestionDiff,
  ThreadBody,
} from "../../review/index.ts";
import { Button } from "../../ui/button.tsx";

const placeOf = ({ side, line, startLine }: DisplacedDraft): string =>
  `${side === "old" ? "old " : ""}${startLine === undefined ? `line ${line}` : `lines ${startLine}–${line}`}`;

/**
 * The drafts new commits left without lines, with the code each was on. They can't post as they
 * are, so the reviewer copies one to where it belongs now or discards it.
 */
export const DisplacedDrafts = ({
  drafts,
  onDiscard,
}: {
  readonly drafts: readonly DisplacedDraft[];
  readonly onDiscard: (draft: DisplacedDraft) => void;
}) =>
  drafts.length === 0 ? null : (
    <section
      aria-label="Drafts on code that changed"
      className="flex flex-col gap-2 rounded-lg border bg-surface-subtle p-3"
    >
      <h2 className="text-caption font-medium text-muted-foreground">
        The new commits changed the code under{" "}
        {drafts.length === 1 ? "this draft" : `these ${drafts.length} drafts`}, so it won't post
        with your review
      </h2>
      {drafts.map((draft) => (
        <DisplacedCard
          key={JSON.stringify(draft)}
          draft={draft}
          onDiscard={() => onDiscard(draft)}
        />
      ))}
    </section>
  );

const DisplacedCard = ({
  draft,
  onDiscard,
}: {
  readonly draft: DisplacedDraft;
  readonly onDiscard: () => void;
}) => {
  const { path, lines, body, suggestion } = draft;
  const [copied, setCopied] = useState(false);
  const language = languageOf({ path, language: null });
  return (
    <CommentCard
      as="article"
      state="outdated"
      aria-label={`Draft on ${path}, ${placeOf(draft)}`}
      className="flex max-w-3xl flex-col gap-2"
    >
      <p className="text-caption wrap-anywhere text-muted-foreground">
        <code className="font-mono text-code-compact">{path}</code> · was on {placeOf(draft)}
      </p>
      {suggestion === undefined ? (
        <CodeBlock text={lines.join("\n")} language={language} />
      ) : (
        <SuggestionDiff
          title="Suggested change"
          removed={lines}
          added={suggestion}
          language={language}
        />
      )}
      {body.trim() !== "" && <ThreadBody blocks={parseBody(body).blocks} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(composeBody(draft)).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDiscard}>
          Discard
        </Button>
      </div>
    </CommentCard>
  );
};
