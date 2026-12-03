import { describe, expect, it } from "vitest";
import { AnalysisId, clarificationId, PointId } from "../../domain/review/index.ts";
import { type ClarificationEvent, createClarificationEvents } from "./index.ts";

const analysis = AnalysisId.parse("a_0000000000000001");
const a = clarificationId(analysis, PointId.parse("f1"), 1);
const b = clarificationId(analysis, PointId.parse("f1"), 2);
const ended: ClarificationEvent = {
  type: "ended",
  clarification: {
    id: a,
    pointId: PointId.parse("f1"),
    order: 1,
    question: "Why?",
    answer: "Because.",
    state: "answered",
    error: null,
    askedAt: "2026-12-03T10:00:00Z",
    endedAt: "2026-12-03T10:00:04Z",
    call: null,
    usage: null,
  },
};

describe("createClarificationEvents", () => {
  it("delivers a clarification's events to its subscribers only, until they leave", () => {
    const events = createClarificationEvents();
    const seenA: ClarificationEvent[] = [];
    const seenB: ClarificationEvent[] = [];
    const leave = events.subscribe(a, (event) => seenA.push(event));
    events.subscribe(b, (event) => seenB.push(event));
    events.emit(a, { type: "text", text: "Be" });
    leave();
    events.emit(a, ended);
    expect(seenA).toEqual([{ type: "text", text: "Be" }]);
    expect(seenB).toEqual([]);
  });

  it("lets a listener leave while it's called, and a function subscribe twice", () => {
    const events = createClarificationEvents();
    const seen: string[] = [];
    const listener = () => seen.push("twice");
    events.subscribe(a, listener);
    events.subscribe(a, listener);
    const leaveSelf: () => void = events.subscribe(a, () => {
      seen.push("self");
      leaveSelf();
    });
    events.emit(a, { type: "text", text: "B" });
    events.emit(a, { type: "text", text: "Be" });
    expect(seen).toEqual(["twice", "twice", "self", "twice", "twice"]);
  });

  it("keeps the latest text until the clarification ends", () => {
    const events = createClarificationEvents();
    expect(events.latestText(a)).toBeNull();
    events.emit(a, { type: "text", text: "Be" });
    events.emit(a, { type: "text", text: "Becau" });
    expect(events.latestText(a)).toBe("Becau");
    expect(events.latestText(b)).toBeNull();
    events.emit(a, ended);
    expect(events.latestText(a)).toBeNull();
  });
});
