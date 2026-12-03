import { z } from "zod";
import { fnv1a64 } from "../shared/index.ts";
import { type AnalysisId, ModelCall, ModelUsage } from "./analysis.ts";
import { PointId } from "./point.ts";
import { Timestamp } from "./primitives.ts";

export const ClarificationId = z
  .string()
  .regex(/^c_[0-9a-f]{16}$/)
  .brand<"ClarificationId">();
export type ClarificationId = z.infer<typeof ClarificationId>;

/** A point's clarifications are numbered from 1, and a new run removes them, so this is unique. */
export const clarificationId = (
  analysisId: AnalysisId,
  pointId: PointId,
  order: number,
): ClarificationId => ClarificationId.parse(`c_${fnv1a64(`${analysisId}/${pointId}/${order}`)}`);

export const ClarificationState = z.enum(["answering", "answered", "failed"]);
export type ClarificationState = z.infer<typeof ClarificationState>;

/** The longest question the reviewer can ask: a paragraph, not a document. */
export const MAX_QUESTION_LENGTH = 2_000;

/** A question the reviewer asked about a point, and Claude's answer. */
export const Clarification = z
  .object({
    id: ClarificationId,
    pointId: PointId,
    /** 1 for the point's first question. */
    order: z.number().int().positive(),
    question: z.string().min(1),
    /** Null until it's answered. */
    answer: z.string().nullable(),
    state: ClarificationState,
    /** Why it failed, in the reviewer's words; null unless it did. */
    error: z.string().nullable(),
    askedAt: Timestamp,
    /** When it was answered or failed; null while it's answering. */
    endedAt: Timestamp.nullable(),
    /** Its model call, for Run details; null while it's answering and when it never reached one. */
    call: ModelCall.nullable(),
    usage: ModelUsage.nullable(),
  })
  .readonly();
export type Clarification = z.infer<typeof Clarification>;

/** One earlier question and its answer, as a follow-up carries it. */
export interface Exchange {
  readonly question: string;
  readonly answer: string;
}

/** Whether a question on the point is still being answered: a point answers one at a time. */
export const answeringOn = (clarifications: readonly Clarification[], pointId: PointId): boolean =>
  clarifications.some((one) => one.pointId === pointId && one.state === "answering");

/** The order the point's next question takes. */
export const nextOrder = (clarifications: readonly Clarification[], pointId: PointId): number =>
  Math.max(0, ...clarifications.filter((one) => one.pointId === pointId).map((one) => one.order)) +
  1;

/**
 * The point's answered exchanges in order, which a follow-up carries. Another point's never: a
 * question carries only its own point's conversation. One that failed has no answer to carry.
 */
export const conversationOf = (
  clarifications: readonly Clarification[],
  pointId: PointId,
): Exchange[] =>
  clarifications
    .filter((one) => one.pointId === pointId)
    .sort((a, b) => a.order - b.order)
    .flatMap(({ question, answer, state }) =>
      state === "answered" && answer !== null ? [{ question, answer }] : [],
    );

const WHITESPACE = " \t\n\r";
const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const HEX = /^[0-9a-fA-F]{4}$/;
const BARE = /^[-+.0-9a-zA-Z]$/;

/**
 * A JSON string from its opening quote at `at`: what it says as far as the text goes, whether it
 * closed, and where it ends. An escape cut at the text's end, or one JSON doesn't have, ends it.
 */
const readString = (
  text: string,
  at: number,
): { readonly value: string; readonly closed: boolean; readonly end: number } => {
  let value = "";
  let i = at + 1;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === '"') return { value, closed: true, end: i + 1 };
    if (c.charCodeAt(0) < 0x20) break;
    if (c !== "\\") {
      value += c;
      i += 1;
      continue;
    }
    const next = text.charAt(i + 1);
    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined) {
      value += simple;
      i += 2;
      continue;
    }
    const hex = text.slice(i + 2, i + 6);
    if (next !== "u" || !HEX.test(hex)) break;
    value += String.fromCharCode(Number.parseInt(hex, 16));
    i += 6;
  }
  // Half of a pair the text hasn't finished is no character yet.
  const last = value.charCodeAt(value.length - 1);
  const trimmed = last >= 0xd800 && last <= 0xdbff ? value.slice(0, -1) : value;
  return { value: trimmed, closed: false, end: -1 };
};

/**
 * The clarification's answer as far as `partial` has written it: the `answer.answer` string of
 * Claude Code's StructuredOutput input so far, `{"answer":{"pass":"clarification","answer":"…`.
 * The text is read from its first `{`; reading stops where it stops being JSON, and what the
 * answer said before that is kept. Empty until the answer's string opens. Never throws.
 */
export const answerSoFar = (partial: string): string => {
  const start = partial.indexOf("{");
  if (start === -1) return "";
  // Each open container, and the key it's under.
  const stack: { readonly bracket: "{" | "["; readonly key: string | null }[] = [];
  let expect: "value" | "key" | "colon" | "after" = "value";
  let key: string | null = null;
  let at = start;
  const inAnswer = () =>
    stack.length === 2 &&
    stack[0]?.bracket === "{" &&
    stack[1]?.bracket === "{" &&
    stack[1].key === "answer" &&
    key === "answer";
  while (at < partial.length) {
    const c = partial.charAt(at);
    if (WHITESPACE.includes(c)) {
      at += 1;
      continue;
    }
    if (stack.length === 0 && expect === "after") break;
    if (c === '"') {
      if (expect !== "value" && expect !== "key") break;
      const read = readString(partial, at);
      if (expect === "value" && inAnswer()) return read.value;
      if (!read.closed) break;
      if (expect === "key") {
        key = read.value;
        expect = "colon";
      } else {
        key = null;
        expect = "after";
      }
      at = read.end;
      continue;
    }
    if (c === ":") {
      if (expect !== "colon") break;
      expect = "value";
      at += 1;
      continue;
    }
    if (c === ",") {
      if (expect !== "after" || stack.length === 0) break;
      expect = stack.at(-1)?.bracket === "{" ? "key" : "value";
      key = null;
      at += 1;
      continue;
    }
    if (c === "{" || c === "[") {
      if (expect !== "value") break;
      stack.push({ bracket: c, key });
      expect = c === "{" ? "key" : "value";
      key = null;
      at += 1;
      continue;
    }
    if (c === "}" || c === "]") {
      const open = stack.at(-1)?.bracket;
      const empty = c === "}" ? expect === "key" : expect === "value";
      if (open !== (c === "}" ? "{" : "[") || (expect !== "after" && !empty)) break;
      stack.pop();
      expect = "after";
      key = null;
      at += 1;
      continue;
    }
    if (BARE.test(c) && expect === "value") {
      let end = at;
      while (end < partial.length && BARE.test(partial.charAt(end))) end += 1;
      expect = "after";
      key = null;
      at = end;
      continue;
    }
    break;
  }
  return "";
};
