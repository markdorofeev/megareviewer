import { describe, expect, it } from "vitest";
import { AnalysisId } from "../../domain/review/index.ts";
import { createFixCheckEvents, type FixCheckEvent } from "./index.ts";

const a = AnalysisId.parse("a_0000000000000001");
const b = AnalysisId.parse("a_0000000000000002");

describe("createFixCheckEvents", () => {
  it("delivers an analysis's events to its subscribers only, until they leave", () => {
    const events = createFixCheckEvents();
    const seenA: FixCheckEvent[] = [];
    const seenB: FixCheckEvent[] = [];
    const leave = events.subscribe(a, (event) => seenA.push(event));
    events.subscribe(b, (event) => seenB.push(event));
    events.emit(a, { type: "idle" });
    leave();
    events.emit(a, { type: "idle" });
    expect(seenA).toEqual([{ type: "idle" }]);
    expect(seenB).toEqual([]);
  });

  it("lets a listener leave while it's called, and a function subscribe twice", () => {
    const events = createFixCheckEvents();
    const seen: string[] = [];
    const listener = () => seen.push("twice");
    events.subscribe(a, listener);
    events.subscribe(a, listener);
    const leaveSelf: () => void = events.subscribe(a, () => {
      seen.push("self");
      leaveSelf();
    });
    events.emit(a, { type: "idle" });
    events.emit(a, { type: "idle" });
    expect(seen).toEqual(["twice", "twice", "self", "twice", "twice"]);
  });
});
