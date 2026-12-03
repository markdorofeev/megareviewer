import { describe, expect, it } from "vitest";
import {
  AnalysisId,
  answeringOn,
  answerSoFar,
  type Clarification,
  clarificationId,
  conversationOf,
  nextOrder,
  PointId,
} from "./index.ts";

const ANSWER =
  'Not quite: `checkout()` in "cart.ts" calls it\nwithout the guard.\tSee line 42 \\ the café ✓ 😀 <b>.';
/** As Claude Code's StructuredOutput input streams it, and spaced as a model may write it. */
const whole = JSON.stringify({ answer: { pass: "clarification", answer: ANSWER } });
const spaced = JSON.stringify({ answer: { answer: ANSWER, pass: "clarification" } }, null, 2);

describe("answerSoFar", () => {
  it("reads the whole answer, whichever order its keys come in", () => {
    expect(answerSoFar(whole)).toBe(ANSWER);
    expect(answerSoFar(spaced)).toBe(ANSWER);
  });

  it.each([
    ["as it streams", whole],
    ["spaced", spaced],
  ])("cut at every byte %s, gives a growing beginning of the answer", (_, text) => {
    let before = "";
    for (let cut = 0; cut <= text.length; cut++) {
      const so = answerSoFar(text.slice(0, cut));
      expect(ANSWER.startsWith(so)).toBe(true);
      expect(so.startsWith(before)).toBe(true);
      before = so;
    }
    expect(before).toBe(ANSWER);
  });

  it("reads only the answer object's answer, not a key of the same name elsewhere", () => {
    expect(answerSoFar('{"answer":"top"}')).toBe("");
    expect(answerSoFar('{"other":{"answer":"no"},"answer":{"answer":"yes')).toBe("yes");
    expect(answerSoFar('{"answer":{"note":{"answer":"no"},"answer":"yes"}}')).toBe("yes");
    expect(answerSoFar('{"answer":{"pass":"findings","findings":[]}}')).toBe("");
  });

  it("gives what came before the text stopped being JSON, and nothing for no JSON", () => {
    expect(answerSoFar("")).toBe("");
    expect(answerSoFar("no braces")).toBe("");
    expect(answerSoFar('{"answer":{"answer":"bad \\x escape"}}')).toBe("bad ");
    expect(answerSoFar('{"answer" {"answer":"x"}}')).toBe("");
    expect(answerSoFar('{"answer":{"answer":"raw\nbreak"}}')).toBe("raw");
  });

  it("never throws on any mutation, and reads the answer whole when it's after it", () => {
    let seed = 87;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const alphabet = '{}[]",:\\nu0123456789aefltr-.\u0000 ';
    const answerEnd = whole.indexOf(JSON.stringify(ANSWER)) + JSON.stringify(ANSWER).length;
    for (let round = 0; round < 3_000; round++) {
      const at = Math.floor(next() * whole.length);
      const char = alphabet.charAt(Math.floor(next() * alphabet.length));
      const so = answerSoFar(whole.slice(0, at) + char + whole.slice(at + 1));
      expect(typeof so).toBe("string");
      if (at >= answerEnd) expect(so).toBe(ANSWER);
    }
  });
});

const analysis = AnalysisId.parse("a_0123456789abcdef");
const f1 = PointId.parse("f1");
const m1 = PointId.parse("m1");

const asked = (
  pointId: PointId,
  order: number,
  state: Clarification["state"],
  answer: string | null,
): Clarification => ({
  id: clarificationId(analysis, pointId, order),
  pointId,
  order,
  question: `q${order} on ${pointId}`,
  answer,
  state,
  error: null,
  askedAt: "2026-12-03T10:00:00Z",
  endedAt: null,
  call: null,
  usage: null,
});

describe("a point's conversation", () => {
  const kept = [
    asked(f1, 2, "failed", null),
    asked(m1, 1, "answered", "about m1"),
    asked(f1, 3, "answered", "third"),
    asked(f1, 1, "answered", "first"),
  ];

  it("carries the point's answered exchanges in order, and never another point's", () => {
    expect(conversationOf(kept, f1)).toEqual([
      { question: "q1 on f1", answer: "first" },
      { question: "q3 on f1", answer: "third" },
    ]);
    expect(conversationOf(kept, m1)).toEqual([{ question: "q1 on m1", answer: "about m1" }]);
  });

  it("numbers a point's next question after its last, from 1", () => {
    expect(nextOrder(kept, f1)).toBe(4);
    expect(nextOrder(kept, PointId.parse("f2"))).toBe(1);
  });

  it("says a point is answering while one of its questions is", () => {
    expect(answeringOn(kept, f1)).toBe(false);
    expect(answeringOn([...kept, asked(f1, 4, "answering", null)], f1)).toBe(true);
    expect(answeringOn([...kept, asked(f1, 4, "answering", null)], m1)).toBe(false);
  });

  it("names a clarification by its analysis, point and order", () => {
    expect(clarificationId(analysis, f1, 1)).toMatch(/^c_[0-9a-f]{16}$/);
    expect(clarificationId(analysis, f1, 1)).not.toBe(clarificationId(analysis, f1, 2));
    expect(clarificationId(analysis, f1, 1)).not.toBe(clarificationId(analysis, m1, 1));
  });
});
