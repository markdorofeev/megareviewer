import { useState } from "react";
import type { ThreadFixCheck } from "../../../contracts/index.ts";
import { type Hunk, interdiff } from "../../../src/domain/diff/index.ts";
import type { FixCheck } from "../../../src/domain/review/index.ts";
import { FixMark } from "../pages/review/FixMark.tsx";
import { GoneHunks } from "../pages/review/GoneHunks.tsx";
import { type Against, SinceRow } from "../pages/review/HunkView.tsx";
import { SinceSwitch } from "../pages/review/SinceSwitch.tsx";
import type { ReviewView } from "../pages/review/since.ts";
import { Facts, YourComments } from "../pages/review/YourComments.tsx";
import { HunkCard, RefChip, ReviewThreadView } from "../review/index.ts";
import { Button } from "../ui/button.tsx";
import { RETRY_FILE, THREADS } from "./fixtures.ts";

const [retry, removed] = RETRY_FILE.hunks;

/** The retry hunk as the reviewer saw it: a fixed second between attempts, and three of them. */
const seen: Hunk | undefined =
  retry === undefined
    ? undefined
    : {
        ...retry,
        lines: retry.lines.map((line) =>
          line.kind === "add" && line.text.includes("attempts = 5")
            ? { ...line, text: line.text.replace("attempts = 5", "attempts = 4") }
            : line,
        ),
      };

/** The reviewer's threads, one in each state a fix check can be in. */
const MINE = (
  [
    ["checking", "Retries forever when the gateway answers 503."],
    ["failed", "This swallows the gateway's error message."],
    ["not-addressed", "Log the attempt number with the error."],
    ["partly", "Cap the total wait, and make the cap configurable."],
    ["unclear", "Does this hold for the async gateway too?"],
    ["explained", "Why not use the shared retry helper?"],
    ["addressed", "Five attempts at 1, 2, 4, 8 s is 15 s before failing."],
  ] as const
).map(([state, body], at) => ({
  state,
  thread: {
    ...THREADS.open,
    id: `PRRT_demo_${at}`,
    comments: [{ ...(THREADS.open.comments[0] ?? never()), id: `c_demo_${at}`, body }],
  },
}));

const checkOf = (state: (typeof MINE)[number]["state"], threadId: string): FixCheck => ({
  threadId,
  lastReviewHead: "e".repeat(40),
  state: state === "checking" || state === "failed" ? state : "done",
  verdict: state === "checking" || state === "failed" ? null : state,
  reason:
    state === "checking" || state === "failed"
      ? null
      : "withRetry stops after 8 s in total now, before checkout's 10 s timeout.",
  lines: [{ path: RETRY_FILE.path, side: "new", startLine: 4, line: 6 }],
  error: state === "failed" ? "Claude Code's plan limit is reached until 14:00" : null,
  startedAt: "2026-10-21T10:00:00Z",
  endedAt: state === "checking" ? null : "2026-10-21T10:00:03Z",
  call: null,
  usage: null,
});

const fixesOf = (landed: boolean): ReadonlyMap<string, ThreadFixCheck> =>
  new Map(
    MINE.map(({ state, thread }, at) => [
      thread.id,
      {
        threadId: thread.id,
        facts: {
          touched: at % 2 === 0,
          tested: at === 6 ? { path: "src/retry.test.ts", definition: "retries" } : null,
        },
        check: checkOf(landed ? state : state === "failed" ? "failed" : "checking", thread.id),
      },
    ]),
  );

/** Your comments with every mark, and the checks landing one by one when asked. */
const YourCommentsDemo = () => {
  const [landed, setLanded] = useState(true);
  const [fixes, setFixes] = useState(() => fixesOf(true));
  const land = () => {
    setLanded(false);
    setFixes(fixesOf(false));
    MINE.forEach(({ state, thread }, at) => {
      if (state === "checking" || state === "failed") return;
      setTimeout(
        () =>
          setFixes((now) =>
            new Map(now).set(thread.id, {
              ...(now.get(thread.id) ?? never()),
              check: checkOf(state, thread.id),
            }),
          ),
        400 * (at + 1),
      );
    });
    setTimeout(() => setLanded(true), 400 * (MINE.length + 1));
  };
  return (
    <div className="flex flex-col gap-2">
      <YourComments
        threads={MINE.map(({ thread }) => thread)}
        fixes={fixes}
        onOpen={() => {}}
        onRetry={() => {}}
      />
      <Button variant="outline" size="sm" className="self-start" disabled={!landed} onClick={land}>
        Land the checks again
      </Button>
    </div>
  );
};

/** A thread's card with its check: addressed folds it to one line, the others stay open. */
const ThreadsWithChecks = () => {
  const addressed = MINE[6];
  const partly = MINE[3];
  if (addressed === undefined || partly === undefined) return null;
  const fixes = fixesOf(true);
  const card = (one: (typeof MINE)[number]) => {
    const fix = fixes.get(one.thread.id);
    if (fix === undefined) return null;
    return (
      <ReviewThreadView
        thread={one.thread}
        authorId="dana-kim"
        now={Date.parse("2026-10-21T10:00:00Z")}
        language="typescript"
        covered={null}
        fix={{
          mark: (
            <span className="inline-flex items-center gap-2">
              <FixMark fix={fix} />
              <Facts facts={fix.facts} />
            </span>
          ),
          detail: (
            <p data-slot="fix-reason" className="pl-8.5 text-caption text-muted-foreground">
              {fix.check?.reason}
              <span className="ml-1.5">
                <RefChip>{`${RETRY_FILE.path.split("/").at(-1)} R4–6`}</RefChip>
              </span>
            </p>
          ),
          folds: fix.check?.verdict === "addressed",
        }}
      />
    );
  };
  return (
    <div className="flex flex-col gap-2">
      {card(addressed)}
      {card(partly)}
    </div>
  );
};

/** The switch read, and while it's read: its place kept, empty. */
const Switches = () => {
  const [view, setView] = useState<ReviewView>("all");
  return (
    <div className="flex flex-wrap items-center gap-4">
      <SinceSwitch view={view} count={3} onChange={setView} />
      <SinceSwitch view="since" count={12} onChange={() => {}} />
      <span className="flex items-center gap-2 text-caption text-muted-foreground">
        While it's read:
        <SinceSwitch view="all" count={null} onChange={() => {}} />
      </span>
    </div>
  );
};

/** A changed hunk under its row, against the last review or the base. */
const ChangedHunk = () => {
  const [against, setAgainst] = useState<Against>("review");
  if (retry === undefined || seen === undefined) return null;
  const lines = interdiff(retry, [seen]);
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <SinceRow
        since={{ kind: "changed", first: true, against, interdiff: lines, onAgainst: setAgainst }}
      />
      <HunkCard
        hunk={against === "review" ? { ...retry, lines } : retry}
        file={RETRY_FILE}
        risk={null}
        inFile
      />
    </div>
  );
};

/** Since your review's parts: the switch, Your comments, a seen and a changed hunk, a gone one. */
export const SinceDemo = () => (
  <div className="flex flex-col gap-4">
    <Switches />
    <YourComments
      threads={[THREADS.open, THREADS.outdated, THREADS.resolved]}
      fixes={new Map()}
      onOpen={() => {}}
    />
    <YourCommentsDemo />
    <ThreadsWithChecks />
    <div className="overflow-hidden rounded-lg border bg-card">
      <SinceRow since={{ kind: "seen", first: true }} />
    </div>
    <ChangedHunk />
    {removed !== undefined && <GoneHunks hunks={[removed]} />}
  </div>
);

function never(): never {
  throw new Error("A fixture is missing");
}
