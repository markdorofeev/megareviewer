import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Hunk } from "../../../src/domain/diff/index.ts";
import {
  type Check,
  ClarificationId,
  PointId,
  PreferenceId,
  type Reviewer,
} from "../../../src/domain/review/index.ts";
import { DEEP_APP_PATHS, JAVA_SERVICE_PATHS, MONOREPO_PATHS } from "../../dev/fixtures/index.ts";
import { type PointTone, VERDICT_STATUS } from "../lib/status.ts";
import { FindingCard } from "../pages/review/PointCard.tsx";
import type { ShownClarification } from "../pages/review/useClarifications.ts";
import {
  CiSummary,
  CollapsedHunk,
  CommentCard,
  CommentComposer,
  CommentField,
  type CommentState,
  type Density,
  DiffSkeleton,
  DiffViewer,
  EmptyState,
  type FileEntry,
  FileTree,
  HunkCard,
  type LineComment,
  type LinePlace,
  type PointLine,
  PrHeader,
  PullRequestStateBadge,
  ReviewerStack,
  ReviewStatusBadge,
  ReviewSubmitPanel,
  type ReviewThreadProps,
  ReviewThreadView,
  SelectionComment,
  type SuggestTool,
  TreeSkeleton,
  useSyntax,
  type ViewLine,
} from "../review/index.ts";
import { Button } from "../ui/button.tsx";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group.tsx";
import {
  ADDED_FILE,
  BINARY_FILE,
  DELETED_FILE,
  generatedFile,
  JAVA_FILE,
  PENDING_COMMENTS,
  POINT_GUIDANCE,
  POINTS,
  PULL_REQUEST,
  RENAMED_FILE,
  RETRY_FILE,
  SUBSTRATEVM_FILES,
  THREADS,
  TREE_FILES,
} from "./fixtures.ts";
import { LandingDemo } from "./LandingDemo.tsx";
import { ReviewBarStates } from "./ReviewBarDemo.tsx";

const DENSITIES: readonly Density[] = ["compact", "default", "comfy"];

const CARD_STATES: readonly (readonly [CommentState, string])[] = [
  ["draft", "A draft: the reviewer's own, posted with the review."],
  ["open", "An open thread."],
  ["resolved", "A resolved thread."],
  ["outdated", "An outdated thread: the code has changed since."],
];

/** The review page's components on made-up data, in each of their states. */
export const DomainComponents = () => {
  return (
    <div className="flex flex-col gap-10">
      <Group title="PR header">
        <div className="overflow-hidden rounded-lg border">
          <PrHeader
            pr={PULL_REQUEST}
            additions={81}
            deletions={56}
            status={VERDICT_STATUS.rejected}
            intent={
              <span>
                Retries back off exponentially instead of waiting a fixed second.{" "}
                <span className="text-muted-foreground">⚠ AbortError is no longer retried</span>
              </span>
            }
            tabs={[
              { value: "files", label: "Files", count: 8 },
              { value: "overview", label: "Overview" },
            ]}
            actions={<Button variant="outline">Details</Button>}
          />
        </div>
        <div className="overflow-hidden rounded-lg border">
          <PrHeader
            compact
            pr={PULL_REQUEST}
            additions={81}
            deletions={56}
            status={VERDICT_STATUS.pending}
            actions={<Button size="sm">Submit review</Button>}
          />
        </div>
      </Group>

      <Group title="The PR's standing: state, review status, CI and reviewers">
        <PrStanding />
      </Group>

      <Group title="Diff viewer">
        <RetryDiff />
      </Group>

      <Group title="Syntax colors on a Java service, hunk by hunk">
        <JavaHunks />
      </Group>

      <Group title="Diff viewer: a 5,000-line file, virtualized">
        <LongDiff />
      </Group>

      <Group title="Diff viewer: deferred, collapsed, binary, new, deleted, renamed, loading">
        <DiffViewer file={generatedFile(400)} deferred="Generated file, 200 lines changed." />
        <DiffViewer file={RETRY_FILE} defaultCollapsed />
        <DiffViewer file={BINARY_FILE} />
        <DiffViewer file={ADDED_FILE} />
        <DiffViewer file={DELETED_FILE} />
        <DiffViewer file={RENAMED_FILE} />
        <DiffSkeleton />
      </Group>

      <Group title="Collapsed hunk">
        <div className="overflow-hidden rounded-lg border">
          <CollapsedHunk hidden={17} />
          <CollapsedHunk hidden={64} onExpand={(direction) => toast(`Expand ${direction}`)} />
          <CollapsedHunk hidden={8} onExpand={() => undefined} />
          <CollapsedHunk hidden={64} expanding />
        </div>
      </Group>

      <Group title="File tree">
        <div className="grid gap-4 md:grid-cols-3">
          <TreeDemo name="A small PR" files={TREE_FILES} active="src/http/retry.ts" />
          <TreeDemo
            name="Java modules, as the design draws them"
            files={SUBSTRATEVM_FILES}
            active={SUBSTRATEVM_FILES[3]?.path ?? null}
          />
          <div className="h-80 rounded-lg border p-2">
            <TreeSkeleton />
          </div>
        </div>
      </Group>

      <Group title="File tree, many folders">
        {/* The rail's width, with Claude's points, threads and long names on the deepest rows. */}
        <div className="flex flex-wrap gap-4">
          <ManyFoldersDemo name="Java service" paths={JAVA_SERVICE_PATHS} />
          <ManyFoldersDemo name="Monorepo" paths={MONOREPO_PATHS} />
          <ManyFoldersDemo name="Deep web app" paths={DEEP_APP_PATHS} />
        </div>
      </Group>

      <Group title="Comment composer">
        <CommentComposer
          autoFocus={false}
          anchor="src/http/retry.ts:16"
          onSubmit={(body) => {
            toast.success(`Comment saved: ${body}`);
          }}
          onCancel={() => toast("Cancelled")}
        />
        <CommentComposer
          autoFocus={false}
          anchor="src/http/retry.ts:45"
          defaultValue="This fails on purpose, to show the error state."
          onSubmit={() => Promise.reject(new Error("offline"))}
        />
      </Group>

      <Group title="The comment field: the comment as it will read, and Suggest change as its diff">
        <div className="flex max-w-3xl flex-col gap-3">
          <EditorDemo label="On a line" suggest={{ lines: ["const RETRIES = 3;"] }} />
          <EditorDemo
            label="Formatted, with a suggestion"
            suggest={{ lines: ["const RETRIES = 3;"] }}
            initial={[
              "Name it for **what it counts**, as `retry()` _reads_ it:",
              "",
              "> attempts, not retries",
              "",
              "- [x] the constant",
              "- [ ] its uses",
              "",
              "```suggestion",
              "const MAX_ATTEMPTS = 3;",
              "```",
            ].join("\n")}
          />
          <EditorDemo
            label="A suggestion that deletes the line, and Markdown kept as written"
            suggest={{ lines: ["const RETRIES = 3;"] }}
            initial={"<sub>As the host renders it.</sub>\n\n```suggestion\n```"}
          />
          <EditorDemo
            label="On a range on Bitbucket, where Suggest change is off"
            suggest={{
              lines: null,
              off: "On Bitbucket, a suggestion on a range would replace only its last line.",
            }}
          />
          <EditorDemo label="The review's summary, with no lines to suggest on" />
        </div>
      </Group>

      <Group title="Comment card">
        <div className="flex max-w-3xl flex-col gap-2">
          {CARD_STATES.map(([state, text]) => (
            <CommentCard key={state} state={state}>
              <p className="text-body">{text}</p>
            </CommentCard>
          ))}
        </div>
      </Group>

      <Group title="A draft on a line: click a line's number or select code to write one, Edit to change it">
        <DraftDemo />
      </Group>

      <Group title="The review bar: Claude, the stepper through its points, the layout and Submit review">
        <ReviewBarStates />
      </Group>

      <Group title="Claude's run landing: Play reads for a moment, then lands">
        <LandingDemo />
      </Group>

      <Group title="Claude's points">
        <PointStates />
      </Group>

      <Group title="Review threads">
        <ThreadDemo label="Open, with a reply" thread={THREADS.open} />
        <ThreadDemo label="Two comments by one person under one header" thread={THREADS.grouped} />
        <ThreadDemo label="Resolved, folded to one line" thread={THREADS.resolved} />
        <ThreadDemo label="Outdated" thread={THREADS.outdated} />
        <ThreadDemo label="With a suggestion" thread={THREADS.suggestion} />
        <ThreadDemo
          label="With Markdown: a heading, emphasis, a quote, lists, a table and a link"
          thread={THREADS.markdown}
        />
        <ThreadDemo
          label="A reply that's posting"
          thread={THREADS.open}
          initialReply={{ text: "Capped it at 1,000 entries.", status: "posting" }}
        />
        <ThreadDemo
          label="A reply that failed"
          thread={THREADS.open}
          initialReply={{
            text: "Capped it at 1,000 entries.",
            status: "failed",
            error: "Can't reach GitHub.",
          }}
        />
      </Group>

      <Group title="Review submit panel">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">As a reviewer:</span>
          <ReviewSubmitPanel
            pending={PENDING_COMMENTS}
            canApprove
            defaultVerdict="request_changes"
            onSubmit={() => new Promise((resolve) => setTimeout(resolve, 600))}
          />
          <span className="text-muted-foreground">On your own PR:</span>
          <AuthorPanel />
        </div>
      </Group>

      <Group title="Empty states">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <EmptyState
              tone="done"
              glyph="✓"
              title="Every finding is in your review"
              body="Submit the review to post it on the pull request."
              actions={[{ label: "Submit review", onClick: () => undefined }]}
            />
          </Card>
          <Card>
            <EmptyState
              glyph="∅"
              title="No changes"
              body="The pull request's head is the same as its base."
            />
          </Card>
          <Card>
            <EmptyState
              tone="info"
              glyph="○"
              title="No comments yet"
              body="Focus a line and press c to comment on it."
            />
          </Card>
          <Card>
            <EmptyState
              inline
              glyph="∅"
              title="No files match"
              body="Nothing in this PR has “payments” in its path."
              actions={[{ label: "Clear filter", onClick: () => undefined }]}
            />
          </Card>
        </div>
      </Group>
    </div>
  );
};

const RetryDiff = () => {
  const tokens = useSyntax(RETRY_FILE);
  const [density, setDensity] = useState<Density>("default");
  const [commenting, setCommenting] = useState<readonly ViewLine[] | null>(null);
  const [expanding, setExpanding] = useState<ReadonlySet<Hunk["id"]>>(new Set());
  const numbers = (commenting ?? []).flatMap((line) => {
    const number = line.newNo ?? line.oldNo;
    return number === null ? [] : [number];
  });
  const first = numbers[0];
  const last = numbers.at(-1);
  const where = `${RETRY_FILE.path}:${first === last ? `${first}` : `${first}–${last}`}`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        Density
        <ToggleGroup
          size="sm"
          variant="outline"
          value={[density]}
          onValueChange={(next) => {
            const chosen = DENSITIES.find((each) => each === next[0]);
            if (chosen !== undefined) setDensity(chosen);
          }}
          aria-label="Density"
        >
          {DENSITIES.map((each) => (
            <ToggleGroupItem key={each} value={each}>
              {each}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="text-caption">
          Click the diff, then ↑ ↓ to move, ⇧↑ ⇧↓ to select, c to comment.
        </span>
      </div>
      <DiffViewer
        file={RETRY_FILE}
        tokens={tokens}
        density={density}
        onComment={setCommenting}
        expanding={expanding}
        onExpand={(before) => {
          setExpanding(new Set([...expanding, before]));
          setTimeout(() => setExpanding(new Set()), 1500);
        }}
      />
      {commenting !== null && (
        <CommentComposer
          anchor={where}
          onSubmit={() => setCommenting(null)}
          onCancel={() => setCommenting(null)}
        />
      )}
    </div>
  );
};

const LongDiff = () => {
  const file = useMemo(() => generatedFile(4000), []);
  return <DiffViewer file={file} height="420px" onComment={() => undefined} />;
};

const TreeDemo = ({
  name,
  files,
  active: initial,
}: {
  readonly name: string;
  readonly files: readonly FileEntry[];
  readonly active: string | null;
}) => {
  const [active, setActive] = useState<string | null>(initial);
  return (
    <div className="flex h-80 flex-col rounded-lg border p-2">
      <p className="px-2 pb-1 text-caption font-medium text-muted-foreground">{name}</p>
      <FileTree files={files} activePath={active} onSelect={setActive} className="flex-1" />
    </div>
  );
};

/** Every third file has Claude's points and threads, and a few are new or renamed. */
const manyFolders = (paths: readonly string[]): FileEntry[] =>
  paths.map((path, at) => ({
    path,
    status: at % 9 === 4 ? "added" : at % 11 === 7 ? "renamed" : "modified",
    additions: (at * 37) % 240,
    deletions: (at * 13) % 60,
    ...(at % 3 === 1 ? { findings: 1 + (at % 2), threads: 2 } : {}),
  }));

const ManyFoldersDemo = ({
  name,
  paths,
}: {
  readonly name: string;
  readonly paths: readonly string[];
}) => {
  const files = useMemo(() => manyFolders(paths), [paths]);
  const [active, setActive] = useState<string | null>(paths[Math.floor(paths.length / 2)] ?? null);
  return (
    <div
      data-slot="many-folders"
      className="flex h-[28rem] w-[17rem] flex-col rounded-lg border p-1"
    >
      <p className="px-2 pt-1 pb-1 text-caption font-medium text-muted-foreground">{name}</p>
      <FileTree files={files} activePath={active} onSelect={setActive} className="flex-1" />
    </div>
  );
};

const AuthorPanel = () => (
  <ReviewSubmitPanel pending={[]} canApprove={false} onSubmit={() => undefined} />
);

/** Drafts on a hunk's lines, kept in memory, as the review page keeps them in local storage. */
const DraftDemo = () => {
  const hunk = RETRY_FILE.hunks[1];
  const [comments, setComments] = useState<readonly LineComment[]>([
    {
      side: "new",
      line: 44,
      body: "`ECONNRESET` and `ETIMEDOUT` aren't the only network errors.",
      suggestion: [
        '  return /^E(CONNRESET|TIMEDOUT|PIPE)$/.test(Reflect.get(error, "code") ?? "");',
      ],
    },
  ]);
  const [open, setOpen] = useState<LinePlace | null>(null);
  if (hunk === undefined) return null;
  return (
    <div className="max-w-4xl overflow-hidden rounded-lg border">
      <HunkCard
        hunk={hunk}
        file={RETRY_FILE}
        risk={null}
        comments={comments}
        openComment={open}
        onOpenComment={(_, place) => setOpen(place)}
        onComment={(_, comment) => {
          const same = (other: LineComment) =>
            other.side === comment.side && other.line === comment.line;
          const empty = comment.body === "" && comment.suggestion === undefined;
          const rest = comments.filter((other) => !same(other));
          setComments(empty ? rest : [...rest, comment]);
        }}
      />
      <SelectionComment onComment={(_, place) => setOpen(place)} />
    </div>
  );
};

/** Java's hunks as the review page's file card shows them, each highlighted from where it starts. */
const JavaHunks = () => (
  <div className="flex max-w-4xl flex-col gap-2">
    {JAVA_FILE.hunks.map((hunk) => (
      <Card key={hunk.id}>
        <HunkCard hunk={hunk} file={JAVA_FILE} risk={null} />
      </Card>
    ))}
  </div>
);

/** A thread on made-up data: replies and resolving answer after a moment, as a host would. */
const ThreadDemo = ({
  label,
  ...props
}: { readonly label: string } & Pick<ReviewThreadProps, "thread" | "initialReply">) => (
  <div className="flex flex-col gap-1">
    <span className="text-caption text-muted-foreground">{label}</span>
    <ReviewThreadView
      authorId="dana-kim"
      now={Date.parse("2026-10-21T10:00:00Z")}
      language="typescript"
      covered={["const RETRIES = 3;"]}
      onReply={async (body) => {
        toast.success(`Replied: ${body}`);
        return null;
      }}
      onResolve={async (resolved) => {
        toast(resolved ? "Resolved" : "Reopened");
        return null;
      }}
      {...props}
    />
  </div>
);

/** Two questions about a finding: one answered, one whose answer is being written. */
const CONVERSATION: readonly ShownClarification[] = [
  {
    id: ClarificationId.parse("c_00000000000000d1"),
    pointId: PointId.parse("f12"),
    order: 1,
    question: "Doesn't the caller retry on its own anyway?",
    answer:
      "No: `submitOrder` in `checkout.ts` calls `send` once and returns its error to the page, line 41. Only this loop retries, so a lost answer is paid for twice.\n\nThe [payments guide](https://example.com/payments) says the same: retry a charge only with the key it was sent with.",
    state: "answered",
    error: null,
    askedAt: "2026-12-03T10:00:00Z",
    endedAt: "2026-12-03T10:00:04Z",
    call: null,
    usage: null,
    written: null,
  },
  {
    id: ClarificationId.parse("c_00000000000000d2"),
    pointId: PointId.parse("f12"),
    order: 2,
    question: "What's the smallest fix?",
    answer: null,
    state: "answering",
    error: null,
    askedAt: "2026-12-03T10:01:00Z",
    endedAt: null,
    call: null,
    usage: null,
    written: "Send an idempotency key with the charge, so `send` can",
  },
];

const Card = ({ children }: { readonly children: ReactNode }) => (
  <div className="rounded-lg border">{children}</div>
);

/**
 * Claude's points one by one: a finding's card, then folded into the review and dismissed; a
 * mismatch no finding names; a finding a preference raised, one a preference left out, folded until
 * Show, and one from a guideline file; a finding with the reviewer's questions about it, one
 * answered and one being answered; and the marks a finding's lines take on their numbers, on
 * unchanged, deleted and added lines.
 */
const PointStates = () => {
  const [finding, mismatch] = POINTS;
  const [shown, setShown] = useState(false);
  const [talking, setTalking] = useState(true);
  if (finding === undefined || mismatch === undefined) return null;
  const actions = {
    state: "open",
    saving: false,
    readOnly: false,
    current: false,
    onRaise: () => {},
    onState: () => {},
    ...POINT_GUIDANCE,
  } as const;
  const [hunk] = RETRY_FILE.hunks;
  const removed =
    hunk?.lines.flatMap((line) =>
      line.newLine !== null && line.newLine >= 22 && line.newLine <= 23 ? [line.text] : [],
    ) ?? null;
  return (
    <div className="flex max-w-4xl flex-col gap-2">
      <FindingCard
        point={finding}
        {...actions}
        current
        inReview={false}
        removed={removed}
        language="typescript"
      />
      <FindingCard
        point={{ ...finding, id: PointId.parse("f7") }}
        {...actions}
        state="raised"
        inReview
        removed={null}
        language={null}
      />
      <FindingCard
        point={{ ...finding, id: PointId.parse("f8"), title: "Swallows the last error" }}
        {...actions}
        state="dismissed"
        inReview={false}
        removed={null}
        language={null}
      />
      <FindingCard point={mismatch} {...actions} inReview={false} removed={null} language={null} />
      <FindingCard
        point={{
          ...finding,
          id: PointId.parse("f9"),
          title: "Tells the caller of a failure 16 s late",
          suggestion: null,
          guidance: {
            effect: "raised",
            label: "Waits a caller can't see or cancel",
            preferenceId: PreferenceId.parse("pref_00000000000000d1"),
            everywhere: true,
          },
        }}
        {...actions}
        inReview={false}
        removed={null}
        language={null}
      />
      <FindingCard
        point={{
          ...finding,
          id: PointId.parse("f10"),
          title: "`attempt` could be `tries`",
          explanation: "The loop counts tries from zero; `attempt + 1` reads as an off-by-one.",
          type: "convention",
          severity: "minor",
          suggestion: null,
          guidance: {
            effect: "left-out",
            label: "Naming",
            preferenceId: PreferenceId.parse("pref_00000000000000d2"),
            everywhere: true,
          },
        }}
        {...actions}
        leftOut={!shown}
        onShow={() => setShown(true)}
        inReview={false}
        removed={null}
        language={null}
      />
      <FindingCard
        point={{
          ...finding,
          id: PointId.parse("f11"),
          title: "Retries a request that isn't idempotent",
          explanation: "A payment whose answer was lost is taken again.",
          type: "contract",
          severity: "blocking",
          suggestion: null,
          guidance: { effect: "raised", label: "REVIEW.md", preferenceId: null, everywhere: false },
        }}
        {...actions}
        inReview={false}
        removed={null}
        language={null}
      />
      <FindingCard
        point={{ ...finding, id: PointId.parse("f12"), suggestion: null }}
        {...actions}
        inReview={false}
        removed={null}
        language={null}
        conversation={{
          exchanges: CONVERSATION,
          onAsk: async () => null,
          askable: true,
          open: talking,
          onOpen: setTalking,
        }}
      />
      {hunk !== undefined && (
        <Card>
          <HunkCard
            hunk={hunk}
            file={RETRY_FILE}
            risk={null}
            pointLines={MARKED_LINES}
            flags={MARK_FLAGS}
          />
        </Card>
      )}
    </div>
  );
};

/** Points' lines on the retry file's first hunk, by "side:line", in each severity's color. */
const MARKED_LINES: ReadonlyMap<string, PointLine> = new Map([
  ["old:14", { kind: "blocking" }],
  ["new:14", { kind: "blocking" }],
  ["new:15", { kind: "major" }],
  ["new:16", { kind: "major" }],
  ["new:18", { kind: "mismatch" }],
  ["old:21", { kind: "minor" }],
  ["new:21", { kind: "minor" }],
  ["new:22", { kind: "minor" }],
  ["new:23", { kind: "mismatch" }],
]);
const MARK_FLAGS: ReadonlyMap<string, PointTone> = new Map([
  ["new:14", "blocking"],
  ["new:16", "major"],
  ["new:18", "mismatch"],
  ["new:22", "minor"],
]);

const HEAD = "9e8d7c6b5a49382716051f2e3d4c5b6a79881726";

const checks = (states: readonly Check["state"][]): Check[] =>
  states.map((state, index) => ({
    name: `check ${index + 1}`,
    state,
    url: `https://ci.example.com/${index + 1}`,
  }));

const REVIEWERS: readonly Reviewer[] = [
  { id: "ls", name: "Lena Sato", team: false, verdict: "changes-requested" },
  { id: "jk", name: "J. K. Ortiz", team: false, verdict: "approved" },
  { id: "sr", name: "Sam Rivera", team: false, verdict: "commented" },
  { id: "ab", name: "Ada Byron", team: false, verdict: null },
  { id: "pl", name: "Platform", team: true, verdict: null },
];

/** The header's standing items in each of their states; each opens its popover on a click. */
const PrStanding = () => (
  <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <PullRequestStateBadge state="open" />
      <PullRequestStateBadge state="draft" />
      <PullRequestStateBadge state="merged" />
      <PullRequestStateBadge state="closed" />
      <ReviewStatusBadge status="approved" />
      <ReviewStatusBadge status="changes-requested" />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <CiSummary checks={checks(Array(12).fill("passed"))} unreadable={null} head={HEAD} />
      <CiSummary
        checks={checks(["failed", "failed", "passed", "running", "skipped"])}
        unreadable={null}
        head={HEAD}
      />
      <CiSummary checks={checks(["running", "passed", "passed"])} unreadable={null} head={HEAD} />
      <CiSummary checks={checks(["skipped"])} unreadable={null} head={HEAD} />
      <CiSummary
        checks={null}
        unreadable="GitHub wouldn't show the checks. A fine-grained token needs read access to Checks and Commit statuses."
        head={HEAD}
      />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <ReviewerStack reviewers={REVIEWERS.slice(0, 1)} />
      <ReviewerStack reviewers={REVIEWERS.slice(0, 3)} />
      <ReviewerStack reviewers={REVIEWERS} />
    </div>
  </div>
);

const EditorDemo = ({
  label,
  suggest,
  initial = "",
}: {
  readonly label: string;
  readonly suggest?: SuggestTool;
  readonly initial?: string;
}) => {
  const [value, setValue] = useState(initial);
  return (
    <CommentField
      aria-label={label}
      placeholder={label}
      value={value}
      suggest={suggest}
      onChange={setValue}
    />
  );
};

const Group = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h3 className="text-heading font-semibold">{title}</h3>
    {children}
  </section>
);
