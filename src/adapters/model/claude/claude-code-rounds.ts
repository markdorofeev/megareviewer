import type { ModelLogEntry, ModelSession, Transcript } from "../../../domain/review/index.ts";

/** When the last thing in a log ended, in ms from its process's start. */
const endOf = (log: readonly ModelLogEntry[]): number =>
  log.reduce((latest, entry) => {
    switch (entry.kind) {
      case "request":
        return Math.max(latest, entry.endedAt);
      case "tool":
        return Math.max(latest, entry.answeredAt ?? entry.at + entry.ms);
      default:
        return Math.max(latest, entry.at + entry.ms);
    }
  }, 0);

const shifted = (entry: ModelLogEntry, by: number): ModelLogEntry => {
  switch (entry.kind) {
    case "request":
      return { ...entry, at: entry.at + by, endedAt: entry.endedAt + by };
    case "tool":
      return {
        ...entry,
        at: entry.at + by,
        answeredAt: entry.answeredAt === null ? null : entry.answeredAt + by,
      };
    default:
      return { ...entry, at: entry.at + by };
  }
};

/**
 * The sessions of a call's rounds as one: a round after an ask is a process of its own, so its log
 * is put after the round before it and the searches between them, `gaps[i]` ms before round i + 1.
 */
export const joinSessions = (
  sessions: readonly ModelSession[],
  gaps: readonly number[],
): ModelSession | undefined => {
  const [first, ...rest] = sessions;
  if (first === undefined) return undefined;
  let log = [...first.log];
  rest.forEach((session, at) => {
    const by = endOf(log) + (gaps[at] ?? 0);
    log = [...log, ...session.log.map((entry) => shifted(entry, by))];
  });
  return {
    turns: sessions.reduce((sum, session) => sum + session.turns, 0),
    log,
    refusals: sessions.flatMap((session) => session.refusals),
    emptySearches: sessions.flatMap((session) => session.emptySearches),
    stopped: sessions.some((session) => session.stopped),
  };
};

/** The transcripts of a call's rounds as one conversation, in the order they ran. */
export const joinTranscripts = (transcripts: readonly Transcript[]): Transcript | null => {
  const [first] = transcripts;
  if (first === undefined) return null;
  return {
    transport: first.transport,
    entries: transcripts.flatMap((transcript, at) => [
      ...(at === 0
        ? []
        : [
            {
              kind: "transport" as const,
              label: "round",
              text: `A new process for round ${at + 1}, with the searches it asked for`,
            },
          ]),
      ...transcript.entries,
    ]),
  };
};
