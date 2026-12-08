// The variant requests, composed from megareviewer's own exports so the flags, schema, lockdown and
// prefix are the real ones; only what each way adds differs.
import {
  claudeCodeSystemPrompt,
  passCall,
  type StructuredCall,
} from "../../../src/adapters/model/claude/claude-code-request.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import type { AnalysisInput } from "../../../src/application/ports/index.ts";
import { type ChangedDefinition, isTestFile, routesOn } from "../../../src/domain/diff/index.ts";
import type { ModelPass } from "../../../src/domain/review/index.ts";
import { OUTSIDE_LINE } from "./search.ts";

export const MODEL = process.env.SPIKE_MODEL ?? "claude-sonnet-5-5";

/** The end of the system prompt's line on <unchanged_callers>, which the new line follows. */
const CALLERS_LINE_END =
  "It's shown because it runs or names what the pull request changes; no hunk holds it.";

/** A: the block after <unchanged_callers>, inside the PR data every pass reads from the cache. */
export const withBlockInPrefix = (input: AnalysisInput, block: string): string => {
  const rendered = renderInput(input);
  if (block === "") return rendered;
  const after = rendered.includes("</unchanged_callers>")
    ? "</unchanged_callers>"
    : "</call_graph>";
  return rendered.replace(after, `${after}\n${block}`);
};

/** A pass's call, the system prompt saying what the block is when there is one. */
export const passWithPrefix = (
  pass: ModelPass,
  input: AnalysisInput,
  block: string,
  message: string = passMessage(pass, undefined),
): StructuredCall => {
  const call = passCall(pass, withBlockInPrefix(input, block), message, MODEL);
  if (block === "") return call;
  const system = claudeCodeSystemPrompt(withBlockInPrefix(input, block));
  if (!system.includes(CALLERS_LINE_END)) throw new Error("the callers line moved");
  return {
    ...call,
    systemPrompt: system.replace(CALLERS_LINE_END, `${CALLERS_LINE_END}\n- ${OUTSIDE_LINE}`),
  };
};

/** B: the findings task, then the line and the block after it, where a retry's answer goes. */
export const findingsWithBlockInMessage = (input: AnalysisInput, block: string): StructuredCall =>
  passCall(
    "findings",
    renderInput(input),
    block === ""
      ? passMessage("findings", undefined)
      : [passMessage("findings", undefined), "", OUTSIDE_LINE, block].join("\n"),
    MODEL,
  );

const words = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase()
    .trim();

/**
 * A: for each definition the PR changes that the base has, outside tests, the repository's name,
 * the name in words, and a route the changed lines declare; each text once.
 */
export const codeQueries = (
  repository: string,
  definitions: readonly ChangedDefinition[],
  input: AnalysisInput,
): string[] => {
  const name = repository.slice(repository.lastIndexOf("/") + 1);
  const routes = input.files.flatMap((file) =>
    file.hunks.flatMap((hunk) =>
      hunk.lines.flatMap((line) => (line.kind === "context" ? [] : routesOn(line.text))),
    ),
  );
  const queries = definitions
    .filter((definition) => !isTestFile(definition.path))
    .map((definition) => `${name} ${words(definition.name)}`);
  const withRoutes = [
    ...queries,
    ...routes.map((route) => `${name} ${route.method} ${route.path}`),
  ];
  return [...new Set(withRoutes)];
};

/** B: the question's message after the passes' prefix, answered in the union's clarification variant. */
export const QUERY_TASK = `Task: search queries.

The reviewer has a semantic code search over other repositories of theirs, which may call this repository's routes, read the data it writes or returns, or use its types. Write up to 5 search queries that would find such code outside this pull request: code that sends requests to what this pull request changes, or reads its fields. Word each query as the behavior the outside code would have, in at most 12 words, naming this repository's service and the field, route or type that changed ("send a request to the payment service to authorise a payment"). A query is only about the code this pull request changes. When nothing it changes can be reached from another repository, write none.

Answer with pass "clarification", your answer the queries, one per line, nothing else.`;

/** The queries in the answer: one per line, at most 5, bullets and quotes taken off. */
export const parseQueries = (answer: string): string[] =>
  answer
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
        .replace(/^["'`]|["'`]$/g, "")
        .trim(),
    )
    .filter((line) => line !== "")
    .slice(0, 5);
