import { z } from "zod";

/**
 * One part of a model call's conversation, in the order it happened. Each transport writes what it
 * has, whole: nothing is cut, since a transcript is read to find what went wrong.
 */
export type TranscriptEntry =
  /** The instructions the call ran under, the PR among them for a pass. */
  | { readonly kind: "system"; readonly text: string }
  /** A message megareviewer sent the model. */
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "thinking"; readonly text: string }
  /** What the model wrote, its answer when the transport takes the answer as text. */
  | { readonly kind: "text"; readonly text: string }
  /** A tool the model called, the structured answer's tool among them; `input` is its JSON. */
  | { readonly kind: "tool-call"; readonly tool: string; readonly input: string }
  | {
      readonly kind: "tool-result";
      readonly tool: string;
      readonly text: string;
      readonly refused: boolean;
    }
  /**
   * What the transport did or said itself, under a label: the request's settings, the schema the
   * answer was held to, an answer it refused, an error, an event megareviewer doesn't know.
   */
  | { readonly kind: "transport"; readonly label: string; readonly text: string };

/** A model call's whole conversation, as its transport saw it. */
export interface Transcript {
  /** "Claude Code 2.1.310", "Anthropic API", "Codex", "opencode": who made the call. */
  readonly transport: string;
  readonly entries: readonly TranscriptEntry[];
}

/** Names a call's transcript within its analysis, and its file: safe in a path and a URL. */
export const TranscriptId = z.string().regex(/^[a-z]+(-[a-z]+)*-\d{1,3}-\d{1,16}(-\d{1,4})?$/);
export type TranscriptId = z.infer<typeof TranscriptId>;

/**
 * A call's pass, attempt and start are unique within an analysis, even for passes run at once.
 * Calls of one kind started together, as the fix checks of an analysis's threads, add their place.
 */
export const transcriptIdOf = (
  call: { readonly pass: string; readonly attempt: number; readonly startedAt: string },
  place?: number,
): TranscriptId =>
  `${call.pass}-${call.attempt}-${Date.parse(call.startedAt)}${place === undefined ? "" : `-${place}`}`;

/** What the file says about the call above its conversation. */
export interface TranscriptHeading {
  readonly pass: string;
  readonly attempt: number;
  readonly startedAt: string;
  readonly durationMs: number;
  /** "Sonnet 5.5"; null when the run's option isn't known. */
  readonly model: string | null;
  readonly outcome: "ok" | "problems" | "failed";
  readonly problems: readonly string[];
  readonly error: string | null;
}

const OUTCOMES = { ok: "Answered", problems: "Answered with problems", failed: "Failed" } as const;

const titleOf = (entry: TranscriptEntry, transport: string): string => {
  switch (entry.kind) {
    case "system":
      return "System";
    case "user":
      return "megareviewer";
    case "thinking":
      return "Model, thinking";
    case "text":
      return "Model";
    case "tool-call":
      return `Model calls ${entry.tool}`;
    case "tool-result":
      return `${entry.tool} ${entry.refused ? "refused" : "gave"}`;
    case "transport":
      return `${transport}: ${entry.label}`;
  }
};

const bodyOf = (entry: TranscriptEntry): string =>
  entry.kind === "tool-call" ? entry.input : entry.text;

/** The call and its whole conversation as plain text, each part under a rule with its title. */
export const renderTranscript = (heading: TranscriptHeading, transcript: Transcript): string => {
  const head = [
    `${heading.pass}, attempt ${heading.attempt}`,
    `Model: ${heading.model ?? "unknown"}, through ${transcript.transport}`,
    `Started ${heading.startedAt}, took ${(heading.durationMs / 1_000).toFixed(1)} s`,
    `Outcome: ${OUTCOMES[heading.outcome]}`,
    ...(heading.error === null ? [] : [`Error: ${heading.error}`]),
    ...heading.problems.map((problem) => `- ${problem}`),
  ];
  const parts = transcript.entries.map(
    (entry) => `━━ ${titleOf(entry, transcript.transport)} ━━\n${bodyOf(entry)}`,
  );
  return `${[head.join("\n"), ...parts].join("\n\n")}\n`;
};
