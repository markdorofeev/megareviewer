import { describe, expect, it } from "vitest";
import type { Hunk, HunkId } from "../../domain/diff/index.ts";
import {
  type Finding,
  FindingId,
  type Intent,
  type ModelCall,
  type Transcript,
  TranscriptId,
} from "../../domain/review/index.ts";
import { err, ok } from "../../domain/shared/index.ts";
import {
  FakeMismatchLinker,
  FixedClock,
  RecordingLogger,
  smallFeatureFiles,
} from "../testing/index.ts";
import { hasLinks, LINK_CALL_MS, runLinkCall } from "./links.ts";

const [route, service] = smallFeatureFiles.flatMap((file) => file.hunks);
if (route === undefined || service === undefined) throw new Error("small-feature has two hunks");
const hunks = new Map<HunkId, Hunk>([route, service].map((one) => [one.id, one]));

const finding = (id: string, on: Hunk): Finding => {
  const line = on.lines.find((one) => one.kind === "add")?.newLine ?? 1;
  return {
    id: FindingId.parse(id),
    title: `Finding ${id}`,
    explanation: "Something there looks wrong.",
    lines: { hunkId: on.id, side: "new", startLine: line, line },
    type: "logic",
    severity: "major",
    suggestion: null,
    mismatch: null,
    guidance: null,
  };
};
const findings = [finding("f1", route), finding("f2", service)];

const intent: Intent = {
  stated: { summary: "Adds receipts.", sources: [{ kind: "description", ref: null }] },
  inferred: { summary: "Adds receipts and caches them.", behaviorChanges: [] },
  mismatches: [
    { kind: "unrequested", description: "Caches receipts", hunkIds: [service.id] },
    { kind: "missing", description: "No PDF", hunkIds: [] },
  ],
};

const deps = () => ({
  clock: new FixedClock("2026-11-27T10:00:00Z"),
  logger: new RecordingLogger(),
});

describe("hasLinks", () => {
  it("is true only with a mismatch and a finding", () => {
    expect(hasLinks(intent, findings)).toBe(true);
    expect(hasLinks(intent, [])).toBe(false);
    expect(hasLinks({ ...intent, mismatches: [] }, findings)).toBe(false);
    expect(hasLinks(null, findings)).toBe(false);
  });
});

describe("runLinkCall", () => {
  it("keeps the call's transcript, answered or failed, and names it on the call", async () => {
    const kept: (Transcript | null)[] = [];
    const keepTranscript = async (call: ModelCall, transcript: Transcript | null) => {
      kept.push(transcript);
      return { ...call, transcript: TranscriptId.parse(`links-1-${kept.length}`) };
    };
    const linker = new FakeMismatchLinker({ transcripts: true });
    linker.script(err({ kind: "overloaded", message: "Anthropic is overloaded" }));
    const failed = await runLinkCall(
      { ...deps(), keepTranscript },
      linker,
      intent,
      findings,
      hunks,
    );
    const answered = await runLinkCall(
      { ...deps(), keepTranscript },
      linker,
      intent,
      findings,
      hunks,
    );

    expect([failed, answered].map((call) => call.modelCalls[0]?.transcript)).toEqual([
      "links-1-1",
      "links-1-2",
    ]);
    expect(kept.map((transcript) => transcript?.entries.at(-1))).toEqual([
      { kind: "transport", label: "Error", text: "Anthropic is overloaded" },
      { kind: "text", text: '{"links":[]}' },
    ]);
  });

  it("reads the mismatches with their hunks' files and the findings' words and lines, no code", async () => {
    const linker = new FakeMismatchLinker();
    await runLinkCall(deps(), linker, intent, findings, hunks);
    const [input] = linker.calls;
    expect(input?.mismatches).toEqual([
      { ref: "m1", kind: "unrequested", description: "Caches receipts", paths: [service.path] },
      { ref: "m2", kind: "missing", description: "No PDF", paths: [] },
    ]);
    expect(input?.findings[0]).toEqual({
      ref: "f1",
      title: "Finding f1",
      explanation: "Something there looks wrong.",
      path: route.path,
      side: "new",
      startLine: findings[0]?.lines.startLine,
      line: findings[0]?.lines.line,
    });
    const code = route.lines.map((one) => one.text).find((text) => text.trim().length > 8);
    expect(code).toBeDefined();
    expect(JSON.stringify(input)).not.toContain(code ?? "");
  });

  it("sets a finding's mismatch and nothing else, and records the call under its name", async () => {
    const linker = new FakeMismatchLinker({
      answer: { links: [{ finding: "f2", mismatch: "m1" }] },
    });
    const linked = await runLinkCall(deps(), linker, intent, findings, hunks);
    expect(linked.findings).toEqual([findings[0], { ...findings[1], mismatch: "m1" }]);
    expect(linked.usage.map((one) => one.pass)).toEqual(["links"]);
    expect(linked.modelCalls).toMatchObject([{ pass: "links", outcome: "ok", problems: [] }]);
  });

  it("leaves out a pair the run doesn't have, and a finding's second", async () => {
    const linker = new FakeMismatchLinker({
      answer: {
        links: [
          { finding: "f9", mismatch: "m1" },
          { finding: "f1", mismatch: "m3" },
          { finding: "f1", mismatch: "x" },
          { finding: " f1 ", mismatch: "m2" },
          { finding: "f1", mismatch: "m1" },
        ],
      },
    });
    const linked = await runLinkCall(deps(), linker, intent, findings, hunks);
    expect(linked.findings.map((one) => one.mismatch)).toEqual(["m2", null]);
    expect(linked.modelCalls[0]?.outcome).toBe("problems");
    expect(linked.modelCalls[0]?.problems).toEqual([
      "Link 1, of finding f9 to the mismatch “Caches receipts”: left out, since the run has no finding f9",
      "Link 2, of the finding “Finding f1” to mismatch m3: left out, since the intent has no such mismatch",
      "Link 3, of the finding “Finding f1” to mismatch x: left out, since the intent has no such mismatch",
      "Link 5, of the finding “Finding f1” to the mismatch “Caches receipts”: left out, since an earlier link already puts that finding on a mismatch",
    ]);
  });

  it("leaves every mismatch a point of its own when the call fails, with why", async () => {
    const linker = new FakeMismatchLinker();
    linker.script(err({ kind: "overloaded", message: "Anthropic is overloaded" }));
    const linked = await runLinkCall(deps(), linker, intent, findings, hunks);
    expect(linked.findings).toEqual(findings);
    expect(linked.usage).toEqual([]);
    expect(linked.modelCalls).toMatchObject([
      { pass: "links", outcome: "failed", error: { message: "Anthropic is overloaded" } },
    ]);
  });

  it("stops waiting after its 20 seconds", async () => {
    const linker = new FakeMismatchLinker({
      answer: { links: [{ finding: "f1", mismatch: "m1" }] },
    });
    const release = linker.hold();
    const on = deps();
    const running = runLinkCall(on, linker, intent, findings, hunks);
    await Promise.resolve();
    on.clock.advance(LINK_CALL_MS);
    const linked = await running;
    release();
    expect(linked.findings).toEqual(findings);
    expect(linked.modelCalls[0]?.error?.message).toMatch(/took more than 20 seconds/);
  });

  it("survives a linker that throws", async () => {
    const linker = new FakeMismatchLinker();
    linker.link = async () => {
      throw new Error("boom");
    };
    const linked = await runLinkCall(deps(), linker, intent, findings, hunks);
    expect(linked.findings).toEqual(findings);
    expect(linked.modelCalls[0]?.error?.kind).toBe("unexpected");
  });

  it("parses an answer of no links as none", async () => {
    const linker = new FakeMismatchLinker();
    linker.script(ok({ links: [] }));
    const linked = await runLinkCall(deps(), linker, intent, findings, hunks);
    expect(linked.findings).toEqual(findings);
    expect(linked.modelCalls[0]?.outcome).toBe("ok");
  });
});
