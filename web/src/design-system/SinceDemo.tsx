import { useState } from "react";
import { type Hunk, interdiff } from "../../../src/domain/diff/index.ts";
import { GoneHunks } from "../pages/review/GoneHunks.tsx";
import { type Against, SinceRow } from "../pages/review/HunkView.tsx";
import { SinceSwitch } from "../pages/review/SinceSwitch.tsx";
import type { ReviewView } from "../pages/review/since.ts";
import { YourComments } from "../pages/review/YourComments.tsx";
import { HunkCard } from "../review/index.ts";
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

/** What the code shows on the open thread since the review: touched, and tested. */
const FIXES = new Map([
  [
    THREADS.open.id,
    {
      threadId: THREADS.open.id,
      facts: { touched: true, tested: { path: "src/retry.test.ts", definition: "retries" } },
      check: null,
    },
  ],
]);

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
      fixes={FIXES}
      onOpen={() => {}}
    />
    <div className="overflow-hidden rounded-lg border bg-card">
      <SinceRow since={{ kind: "seen", first: true }} />
    </div>
    <ChangedHunk />
    {removed !== undefined && <GoneHunks hunks={[removed]} />}
  </div>
);
