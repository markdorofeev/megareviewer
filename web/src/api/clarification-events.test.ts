import { describe, expect, it } from "vitest";
import { type Clarification, clarificationId, PointId } from "../../../src/domain/review/index.ts";
import { fixtureAnalysisView } from "../../dev/fixtures/index.ts";
import { type ClarificationStreamEvent, followClarification } from "./clarification-events.ts";
import type { EventStream } from "./events.ts";

const id = fixtureAnalysisView.analysis.id;
const asked = clarificationId(id, PointId.parse("f1"), 1);
const answered: Clarification = {
  id: asked,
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
  const events: ClarificationStreamEvent[] = [];
  let stream: FakeEventStream | undefined;
  const stop = followClarification(
    id,
    asked,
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

describe("followClarification", () => {
  it("opens the clarification's stream with the token in the query", () => {
    expect(follow().stream.url).toBe(
      `/api/analyses/${id}/clarifications/${asked}/events?token=a+b`,
    );
  });

  it("gives the answer as it's written, then its end, and closes", () => {
    const { events, stream } = follow();
    stream.emit("text", JSON.stringify({ text: "Be" }));
    stream.emit("text", "not json");
    stream.emit("answered", JSON.stringify({ clarification: answered }));
    expect(events).toEqual([
      { type: "text", text: "Be" },
      { type: "ended", clarification: answered },
    ]);
    expect(stream.closed).toBe(true);
  });

  it("ends a failed one too, and says an end it can't read or a lost connection is lost", () => {
    const failed = { ...answered, state: "failed" as const, answer: null, error: "Overloaded" };
    const first = follow();
    first.stream.emit("failed", JSON.stringify({ clarification: failed }));
    expect(first.events).toEqual([{ type: "ended", clarification: failed }]);
    const second = follow();
    second.stream.emit("error");
    second.stream.emit("answered", "{}");
    expect(second.events).toEqual([{ type: "lost" }, { type: "lost" }]);
    const third = follow();
    third.stop();
    third.stream.emit("error");
    expect(third.events).toEqual([]);
    expect(third.stream.closed).toBe(true);
  });
});
