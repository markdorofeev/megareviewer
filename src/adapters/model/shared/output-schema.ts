import { z } from "zod";
import {
  DataFlow,
  FindingDraft,
  IntentDraft,
  SentFindingDraft,
  SentFindingDraftWithHistory,
  StepDraft,
} from "../../../domain/review/index.ts";

// The drafts check only what the sent schema says: the rest is checked item by item after the
// parse, so one wrong value costs its item and not the answer.
// A question about a point answers through the same union as the run's passes, so that it reads
// their prefix from the cache: the schema is a tool before the system prompt.
const reviewVariants = <F extends z.ZodType>(finding: F) =>
  [
    z.object({ pass: z.literal("intent"), intent: IntentDraft }),
    z.object({ pass: z.literal("findings"), findings: z.array(finding) }),
    z.object({ pass: z.literal("clarification"), answer: z.string() }),
  ] as const;

const STEPS_VARIANT = z.object({
  pass: z.literal("steps"),
  steps: z.array(StepDraft),
  // An answer recorded before the flow has none.
  flow: DataFlow.nullable().default(null),
});

const REVIEW_VARIANTS = reviewVariants(SentFindingDraft);
const HISTORY_VARIANTS = reviewVariants(SentFindingDraftWithHistory);

/**
 * One schema for the review's two passes and a question about a point, tagged by pass. Changing
 * the output format invalidates the prompt cache, so every call of a transport that enforces one
 * sends the same.
 */
export const ReviewPassAnswer = z.object({ answer: z.discriminatedUnion("pass", REVIEW_VARIANTS) });

/** The two and the steps pass, for a run that asks for the tour: every pass of it sends this one. */
export const PassAnswer = z.object({
  answer: z.discriminatedUnion("pass", [...REVIEW_VARIANTS, STEPS_VARIANT]),
});

/**
 * As `ReviewPassAnswer` and `PassAnswer`, for a run given line history: a finding says which past
 * changes it cites. A run without it sends the two, so its request is what it was before.
 */
export const HistoryReviewPassAnswer = z.object({
  answer: z.discriminatedUnion("pass", HISTORY_VARIANTS),
});
export const HistoryPassAnswer = z.object({
  answer: z.discriminatedUnion("pass", [...HISTORY_VARIANTS, STEPS_VARIANT]),
});

/** What every answer is parsed with, whichever was sent: it takes every answer the others do. */
export const AnyPassAnswer = z.object({
  answer: z.discriminatedUnion("pass", [...reviewVariants(FindingDraft), STEPS_VARIANT]),
});
export type AnyPassAnswer = z.infer<typeof AnyPassAnswer>;

type JsonSchema = { readonly [key: string]: unknown };

/**
 * Keywords structured outputs enforce, and all the drafts' schemas check. Anything else (pattern,
 * minLength) the model is never told, so it's checked after the parse, on the item it's in.
 */
export const KEPT: ReadonlySet<string> = new Set([
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "const",
  "anyOf",
  "description",
]);

const isSchema = (value: unknown): value is JsonSchema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const strict = (schema: JsonSchema): JsonSchema => {
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(schema)) {
    // Zod writes discriminated unions as oneOf, which structured outputs don't support. The
    // variants' "pass" constants make them exclusive anyway.
    const key = name === "oneOf" ? "anyOf" : name;
    if (!KEPT.has(key)) continue;
    if (key === "properties" && isSchema(value)) {
      result[key] = Object.fromEntries(
        Object.entries(value).map(([name, property]) => [
          name,
          isSchema(property) ? strict(property) : property,
        ]),
      );
    } else if (key === "items" && isSchema(value)) {
      result[key] = strict(value);
    } else if (key === "anyOf" && Array.isArray(value)) {
      result[key] = value.map((variant: unknown) =>
        isSchema(variant) ? strict(variant) : variant,
      );
    } else {
      result[key] = value;
    }
  }
  if (result.type === "object") result.additionalProperties = false;
  return result;
};

/**
 * The JSON schema sent as the output format. The SDK's Zod helper turns enum and const into
 * descriptions, which would let the model answer with a severity outside the
 * enum; this keeps them, inlines references and drops what the API doesn't support.
 */
export const toStrictJsonSchema = (schema: z.ZodType): JsonSchema =>
  strict(z.toJSONSchema(schema, { reused: "inline", io: "output" }));

export const PASS_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(ReviewPassAnswer),
} as const;

export const TOUR_PASS_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(PassAnswer),
} as const;

const HISTORY_PASS_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(HistoryReviewPassAnswer),
} as const;

const HISTORY_TOUR_PASS_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(HistoryPassAnswer),
} as const;

/** The variant a findings pass asks to search with, in place of answering. */
export const SEARCH_VARIANT = z.object({ pass: z.literal("search"), queries: z.array(z.string()) });

const withSearchVariant = (schema: typeof ReviewPassAnswer | typeof PassAnswer) =>
  z.object({
    answer: z.discriminatedUnion("pass", [...schema.shape.answer.options, SEARCH_VARIANT]),
  });

/**
 * The union a pass of a run sends, as a schema, for a transport that adds a variant of its own: with
 * the steps pass's variant when the run asked for the tour, a finding's citations when it was given
 * line history, and the variant that asks to search when it can search. A run that can't search
 * sends what it sent before code search.
 */
export const passAnswerSchema = (tour: boolean | undefined, history = false, search = false) => {
  const union = history
    ? tour === true
      ? HistoryPassAnswer
      : HistoryReviewPassAnswer
    : tour === true
      ? PassAnswer
      : ReviewPassAnswer;
  return search ? withSearchVariant(union) : union;
};

const SEARCH_FORMATS = new Map<
  string,
  { readonly type: "json_schema"; readonly schema: JsonSchema }
>();

/** The format every pass of a run sends: `passAnswerSchema`'s union as a JSON schema. */
export const passAnswerFormat = (tour: boolean | undefined, history = false, search = false) => {
  if (!search) {
    return history
      ? tour === true
        ? HISTORY_TOUR_PASS_ANSWER_FORMAT
        : HISTORY_PASS_ANSWER_FORMAT
      : tour === true
        ? TOUR_PASS_ANSWER_FORMAT
        : PASS_ANSWER_FORMAT;
  }
  const key = `${tour === true}/${history}`;
  const made = SEARCH_FORMATS.get(key) ?? {
    type: "json_schema" as const,
    schema: toStrictJsonSchema(passAnswerSchema(tour, history, true)),
  };
  SEARCH_FORMATS.set(key, made);
  return made;
};
