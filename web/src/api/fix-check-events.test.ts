import { describe, expect, it } from "vitest";
import type { FixCheck } from "../../../src/domain/review/index.ts";
import { fixtureAnalysisView } from "../../dev/fixtures/index.ts";
import type { EventStream } from "./events.ts";
import { type FixCheckStreamEvent, followFixChecks } from "./fix-check-events.ts";

const id = fixtureAnalysisView.analysis.id;
const check: FixCheck = {
  threadId: "T1",
  lastReviewHead: "a".repeat(40),
  state: "done",
  verdict: "addressed",
  reason: "Checked first.",
  lines: [],
  error: null,
  startedAt: "2026-12-18T10:00:00Z",
  endedAt: "2026-12-18T10:00:03Z",
  call: null,
  usage: null,
};

class FakeEventStream implements EventStream {
  readyState = 0;
  closed = false;
  private readonly listeners = new Map<string, ((event: { readonly data?: unknown }) => void)[]>();
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: { readonly data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, data?: string) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data });
  }
}

const follow = () => {
  const events: FixCheckStreamEvent[] = [];
  let stream: FakeEventStream | undefined;
  const stop = followFixChecks(
    id,
    "a b",
    (event) => events.push(event),
    (url) => {
      stream = new FakeEventStream(url);
      return stream;
    },
  );
  if (stream === undefined) throw new Error("no stream opened");
  return { events, stream, stop };
};

describe("followFixChecks", () => {
  it("opens the analysis's fix checks stream with the token in the query", () => {
    expect(follow().stream.url).toBe(`/api/analyses/${id}/fix-checks/events?token=a+b`);
  });

  it("gives each check as it lands, skips one it can't read, then idle, and closes", () => {
    const { events, stream } = follow();
    stream.emit("check", JSON.stringify({ check }));
    stream.emit("check", "not json");
    stream.emit("check", JSON.stringify({ check: { ...check, verdict: "fine" } }));
    stream.emit("idle", "{}");
    expect(events).toEqual([{ type: "check", check }, { type: "idle" }]);
    expect(stream.closed).toBe(true);
  });

  it("says a lost connection is lost, until it's stopped", () => {
    const first = follow();
    first.stream.emit("error");
    expect(first.events).toEqual([{ type: "lost" }]);
    const second = follow();
    second.stop();
    second.stream.emit("error");
    expect(second.events).toEqual([]);
    expect(second.stream.closed).toBe(true);
  });
});
