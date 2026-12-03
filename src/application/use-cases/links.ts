import type { Hunk, HunkId } from "../../domain/diff/index.ts";
import {
  type Finding,
  type Intent,
  MismatchId,
  type ModelCall,
  type ModelError,
  type ModelUsage,
} from "../../domain/review/index.ts";
import { err, type Result } from "../../domain/shared/index.ts";
import type { LinkOutput, MismatchLinker } from "../ports/index.ts";
import type { AppDeps } from "./deps.ts";
import type { PassDeps } from "./model-passes.ts";
import { transcriptCatcher } from "./transcripts.ts";

/** How long the landing waits for the link call. */
export const LINK_CALL_MS = 20_000;

export interface LinkCall {
  /** The run's findings, each the call linked with the mismatch it shows. */
  readonly findings: readonly Finding[];
  readonly usage: readonly ModelUsage[];
  readonly modelCalls: readonly ModelCall[];
}

const TIMED_OUT: ModelError = {
  kind: "network",
  message: `The link call took more than ${LINK_CALL_MS / 1000} seconds, so each mismatch is a point of its own`,
};

/** Whether a run has something to link: a mismatch and a finding. */
export const hasLinks = (intent: Intent | null, findings: readonly Finding[]): boolean =>
  (intent?.mismatches.length ?? 0) > 0 && findings.length > 0;

/**
 * The link call of a model run, once its intent and findings have answered: asks which finding
 * shows which of the intent's mismatches, and sets each finding's `mismatch` to the first the
 * server can stand behind, a mismatch the run has. It changes nothing else. Its failure, an answer
 * outside the schema or a call over LINK_CALL_MS leaves every mismatch a point of its own, with the
 * call's record saying why. Never throws.
 */
export const runLinkCall = async (
  deps: Pick<AppDeps, "clock" | "logger"> & Pick<PassDeps, "keepTranscript">,
  linker: MismatchLinker,
  intent: Intent,
  findings: readonly Finding[],
  hunks: ReadonlyMap<HunkId, Hunk>,
): Promise<LinkCall> => {
  const startedAt = deps.clock.now();
  const transcript = transcriptCatcher();
  const keep = (call: ModelCall) =>
    deps.keepTranscript === undefined ? call : deps.keepTranscript(call, transcript.caught());
  const pathOf = (hunkId: HunkId): string | null => hunks.get(hunkId)?.path ?? null;
  const input = {
    mismatches: intent.mismatches.map((mismatch, index) => ({
      ref: `m${index + 1}`,
      kind: mismatch.kind,
      description: mismatch.description,
      paths: [...new Set(mismatch.hunkIds.flatMap((id) => pathOf(id) ?? []))],
    })),
    findings: findings.map(({ id, title, explanation, lines }) => ({
      ref: id,
      title,
      explanation,
      path: pathOf(lines.hunkId) ?? "",
      side: lines.side,
      startLine: lines.startLine,
      line: lines.line,
    })),
  };
  const answered = await Promise.race([
    linker
      .link(input, { onTranscript: transcript.onTranscript })
      .catch(
        (error: unknown): Result<LinkOutput, ModelError> =>
          err({ kind: "unexpected", message: `The link call crashed: ${String(error)}` }),
      ),
    deps.clock.wait(LINK_CALL_MS).then((): Result<never, ModelError> => err(TIMED_OUT)),
  ]);
  const durationMs = Math.max(0, Date.parse(deps.clock.now()) - Date.parse(startedAt));
  const record = { pass: "links" as const, attempt: 1, startedAt, durationMs, reads: [] };
  if (!answered.ok) {
    deps.logger.warn("Model call failed", {
      pass: "links",
      attempt: 1,
      durationMs,
      kind: answered.error.kind,
      message: answered.error.message,
    });
    return {
      findings,
      usage: [],
      modelCalls: [
        await keep({ ...record, outcome: "failed", problems: [], error: answered.error }),
      ],
    };
  }

  const known = new Set<string>(findings.map((finding) => finding.id));
  const mismatches = intent.mismatches.length;
  const linked = new Map<string, MismatchId>();
  const problems: string[] = [];
  const titles = new Map<string, string>(findings.map(({ id, title }) => [id, title]));
  // The reviewer knows a finding by its title and a mismatch by its words, never by the ID the call uses.
  const findingNamed = (id: string) => {
    const title = titles.get(id);
    return title === undefined ? `finding ${id || "(none)"}` : `the finding “${title}”`;
  };
  const mismatchNamed = (id: string) => {
    const description = intent.mismatches[Number(id.slice(1)) - 1]?.description;
    return description === undefined
      ? `mismatch ${id || "(none)"}`
      : `the mismatch “${description}”`;
  };
  for (const [index, link] of answered.value.value.links.entries()) {
    const finding = link.finding.trim();
    const mismatch = MismatchId.safeParse(link.mismatch.trim());
    const at = `Link ${index + 1}, of ${findingNamed(finding)} to ${mismatchNamed(link.mismatch.trim())}`;
    if (!known.has(finding)) {
      problems.push(`${at}: left out, since the run has no finding ${finding || "(none)"}`);
    } else if (!mismatch.success || Number(mismatch.data.slice(1)) > mismatches) {
      problems.push(`${at}: left out, since the intent has no such mismatch`);
    } else if (linked.has(finding)) {
      problems.push(
        `${at}: left out, since an earlier link already puts that finding on a mismatch`,
      );
    } else {
      linked.set(finding, mismatch.data);
    }
  }
  deps.logger.info("Model call answered", {
    pass: "links",
    attempt: 1,
    durationMs,
    problems,
    links: linked.size,
  });
  return {
    findings: findings.map((finding) => ({ ...finding, mismatch: linked.get(finding.id) ?? null })),
    usage: [{ ...answered.value.usage, pass: "links", startedAt, durationMs }],
    modelCalls: [
      await keep({
        ...record,
        outcome: problems.length > 0 ? "problems" : "ok",
        problems,
        error: null,
      }),
    ],
  };
};
