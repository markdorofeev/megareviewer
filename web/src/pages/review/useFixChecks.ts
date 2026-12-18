import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadFixCheck } from "../../../../contracts/index.ts";
import type { AnalysisId, FixCheck, ThreadId } from "../../../../src/domain/review/index.ts";
import { useApi } from "../../api/index.ts";

export interface FixChecks {
  /** Each of the reviewer's threads, by ID: the code's facts and Claude's check. */
  readonly byThread: ReadonlyMap<ThreadId, ThreadFixCheck>;
  /** Checks one thread again, alone. */
  readonly recheck: (threadId: ThreadId) => void;
}

const NONE: ReadonlyMap<ThreadId, ThreadFixCheck> = new Map();

/** The threads with a check landed in, where the check is of the same last review. */
const landed = (
  threads: ReadonlyMap<ThreadId, ThreadFixCheck>,
  check: FixCheck,
  head: string | null,
): ReadonlyMap<ThreadId, ThreadFixCheck> => {
  const known = threads.get(check.threadId);
  if (known === undefined || check.lastReviewHead !== head) return threads;
  return new Map(threads).set(check.threadId, { ...known, check });
};

/**
 * The fix check of the reviewer's threads: asked the first time Since your review is opened on
 * the analysis, which starts it on the server, and followed while any check runs. Asking again,
 * after a reload or a lost stream, starts nothing the server has; it answers what it has.
 */
export const useFixChecks = (analysisId: AnalysisId, open: boolean): FixChecks => {
  const { client, followFixChecks } = useApi();
  const [byThread, setByThread] = useState<ReadonlyMap<ThreadId, ThreadFixCheck>>(NONE);
  const [head, setHead] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  // A new read after a lost stream: the number of the latest, so an older answer is dropped.
  const [read, setRead] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (open) setAsked(true);
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `read` asks again.
  useEffect(() => {
    if (!asked) return;
    latest.current += 1;
    const request = latest.current;
    void client.checkFixes(analysisId).then((result) => {
      if (request !== latest.current || !result.ok) return;
      setHead(result.value.lastReviewHead);
      setByThread(new Map(result.value.threads.map((one) => [one.threadId, one] as const)));
    });
  }, [asked, client, analysisId, read]);

  const checking = [...byThread.values()].some((one) => one.check?.state === "checking");
  useEffect(() => {
    if (!checking) return;
    return followFixChecks(analysisId, (event) => {
      if (event.type === "check") setByThread((threads) => landed(threads, event.check, head));
      if (event.type === "lost") setRead((count) => count + 1);
    });
  }, [checking, analysisId, followFixChecks, head]);

  const recheck = useCallback(
    (threadId: ThreadId) => {
      void client.recheckFix(analysisId, threadId).then((result) => {
        if (result.ok) setByThread((threads) => landed(threads, result.value, head));
      });
    },
    [client, analysisId, head],
  );

  return { byThread, recheck };
};
