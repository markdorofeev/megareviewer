import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HunkId } from "../../../../src/domain/diff/index.ts";
import type { PointTone } from "../../lib/status.ts";
import { DiffLine, type LineMark, type LineMarkKind, segments } from "./diff-line.tsx";
import type { ViewLine } from "./rows.ts";

const line = (overrides: Partial<ViewLine> = {}): ViewLine => ({
  key: "h:0",
  hunkId: HunkId.parse("h_0000000000000001"),
  kind: "add",
  oldNo: null,
  newNo: 7,
  text: "  return save(host);",
  tokens: [
    { text: "  ", type: null },
    { text: "return", type: "keyword" },
    { text: " sa", type: null },
    { text: "ve", type: "function" },
    { text: "(host);", type: null },
  ],
  wordRanges: [],
  notes: [],
  ...overrides,
});

const mark = (start: number, end: number): LineMark => ({
  start,
  end,
  render: (code) => <u data-mark={start}>{code}</u>,
});

describe("segments", () => {
  it("cuts at the edges of marks, without counting them as changed", () => {
    expect(
      segments(
        "ab cd",
        [{ text: "ab cd", type: null }],
        [{ start: 0, end: 1 }],
        [{ start: 3, end: 5 }],
      ),
    ).toEqual([
      { text: "a", type: null, changed: true, start: 0 },
      { text: "b ", type: null, changed: false, start: 1 },
      { text: "cd", type: null, changed: false, start: 3 },
    ]);
  });
});

describe("DiffLine marks", () => {
  it("wraps a mark's range across syntax tokens and changed words", () => {
    const { container } = render(
      <DiffLine line={line({ wordRanges: [{ start: 9, end: 11 }] })} marks={[mark(9, 13)]} />,
    );
    const marked = container.querySelector("u[data-mark='9']");
    expect(marked?.textContent).toBe("save");
    expect(marked?.querySelector("[data-changed]")?.textContent).toBe("sa");
    expect(marked?.querySelector(".text-syntax-function")?.textContent).toBe("ve");
    expect(container.querySelector("[role=gridcell]:last-child")?.textContent).toContain(
      "  return save(host);",
    );
  });

  it("wraps each mark apart, leaving the rest of the line as it was", () => {
    const { container } = render(
      <DiffLine line={line({ tokens: null, text: "f(g(x))" })} marks={[mark(0, 1), mark(2, 3)]} />,
    );
    expect([...container.querySelectorAll("u")].map((one) => one.textContent)).toEqual(["f", "g"]);
    const unmarked = render(<DiffLine line={line({ tokens: null, text: "f(g(x))" })} />);
    expect(unmarked.container.querySelector("u")).toBeNull();
    expect(unmarked.container.textContent).toBe(container.textContent);
  });
});

describe("a point's mark", () => {
  const cells = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>("[role=gridcell]"),
  ];
  const lane = (container: HTMLElement) =>
    container.querySelector<HTMLElement>("[data-slot=marks-lane]");

  it("is in the lane at the row's left edge, before the numbers, which it leaves neutral", () => {
    const { container } = render(
      <DiffLine line={line({ kind: "add", oldNo: null, newNo: 7 })} pointKind="blocking" />,
    );
    const row = container.querySelector("[role=row]");
    expect(row?.firstElementChild).toBe(lane(container));
    expect(lane(container)?.dataset.pointMark).toBe("blocking");
    for (const cell of cells(container).slice(0, 2)) {
      expect(cell.dataset.pointMark).toBeUndefined();
      expect(cell.className).not.toMatch(/finding|primary|ai-soft|before:/);
      expect(cell.className).toContain("text-diff-gutter-fg");
      expect(cell.className).toContain("bg-diff-add-bg");
    }
  });

  it("is in the lane of the old half in the old side of a split", () => {
    const { container } = render(
      <DiffLine
        line={line({ kind: "del", oldNo: 6, newNo: null })}
        layout="split-old"
        pointKind="major"
      />,
    );
    expect(lane(container)?.dataset.pointMark).toBe("major");
    expect(cells(container).map((cell) => cell.textContent)).toEqual(["6", expect.any(String)]);
  });

  it("has a bar in the finding's amber whatever its severity, grey for a mismatch or a step", () => {
    const of = (kind: LineMarkKind) =>
      lane(render(<DiffLine line={line()} pointKind={kind} />).container)?.className ?? "";
    for (const severity of ["blocking", "major", "minor"] as const) {
      expect(of(severity)).toContain("before:bg-finding");
    }
    expect(of("mismatch")).toContain("before:bg-muted-foreground");
    expect(of("step")).toContain("before:bg-muted-foreground");
    expect(lane(render(<DiffLine line={line()} />).container)?.className).not.toContain("before:");
  });

  it("holds a step's number on its first line", () => {
    const number = (stepNumber: number | null) =>
      render(
        <DiffLine line={line()} pointKind="step" stepNumber={stepNumber} />,
      ).container.querySelector("[data-slot=step-number]");
    expect(number(2)?.textContent).toBe("2");
    expect(number(null)).toBeNull();
  });

  it("shows the flag on any line, from 1,000 up too", () => {
    const { container } = render(
      <DiffLine line={line({ newNo: 1_234 })} pointKind="minor" flag="minor" />,
    );
    expect(lane(container)?.querySelector("[data-slot=finding-flag]")?.textContent).toBe("●");
  });

  it("flags the end of the lines with the severity's glyph, and a mismatch with the bug", () => {
    const flag = (tone: PointTone | null) =>
      render(<DiffLine line={line()} flag={tone} />).container.querySelector(
        "[data-slot=finding-flag]",
      );
    expect(flag("blocking")?.textContent).toBe("■");
    expect(flag("major")?.textContent).toBe("▲");
    expect(flag("minor")?.textContent).toBe("●");
    expect(flag("major")?.getAttribute("class")).toContain("text-finding");
    expect(flag("mismatch")?.tagName.toLowerCase()).toBe("svg");
    expect(flag("mismatch")?.getAttribute("class")).toContain("text-muted-foreground");
    expect(flag(null)).toBeNull();
  });

  it("leaves the edge bar to the focus, the open comment box and selected lines", () => {
    const row = (props: { focused?: boolean; marked?: boolean; selected?: boolean }) =>
      render(<DiffLine line={line()} pointKind="major" {...props} />).container.querySelector(
        "[role=row]",
      )?.className ?? "";
    expect(row({})).not.toMatch(/after:w-\[3px\]/);
    expect(row({ focused: true })).toMatch(/after:bg-ring/);
    expect(row({ marked: true })).toMatch(/after:bg-ring/);
    expect(row({ selected: true })).toMatch(/after:bg-ring/);
  });

  it("leaves a selected line's background the diff's: a rail, no wash", () => {
    const row = render(<DiffLine line={line()} selected />).container.querySelector("[role=row]");
    expect(row?.getAttribute("aria-selected")).toBe("true");
    expect(row?.className).toContain("bg-diff-add-bg");
    expect(row?.className).not.toMatch(/before:bg-primary/);
  });
});

describe("the comment button on a line's number", () => {
  const numbered = (overrides: Partial<ViewLine> = {}, flagged = false) => {
    const { container } = render(
      <DiffLine
        line={line(overrides)}
        flag={flagged ? "major" : null}
        numberButton={{ side: "new", label: "Comment on line 7", onClick: () => {} }}
      />,
    );
    const button = container.querySelector("button");
    if (button === null) throw new Error("no number button");
    return {
      row: container.querySelector("[role=row]"),
      classes: button.className.split(" "),
      flag: container.querySelector("[data-slot=finding-flag]"),
    };
  };
  const plusOnRow = "group-hover/line:before:content-['+']";

  it("shows only a quiet plus while the pointer is on the row, and fills on its own hover or focus", () => {
    const { row, classes } = numbered();
    expect(row?.className).not.toMatch(/cursor-pointer|hover:before/);
    expect(classes).toContain(plusOnRow);
    expect(classes).toContain("before:text-muted-foreground");
    expect(classes.filter((one) => one.startsWith("group-hover/line:bg"))).toEqual([]);
    for (const on of ["hover", "focus-visible"]) {
      expect(classes).toContain(`${on}:bg-primary`);
      expect(classes).toContain(`${on}:text-primary-foreground`);
      expect(classes).toContain(`${on}:before:content-['+']`);
      expect(classes).toContain(`${on}:before:text-primary-foreground`);
    }
  });

  it("has no plus from 10,000, where the cell has no room for it", () => {
    expect(numbered({ newNo: 10_000 }).classes.filter((one) => one.includes("content"))).toEqual(
      [],
    );
    expect(numbered({ newNo: 9_999 }).classes).toContain(plusOnRow);
  });

  it("shows the plus on the row's hover beside a flagged line too, the flag being in the lane", () => {
    const { classes, flag } = numbered({}, true);
    expect(classes).toContain(plusOnRow);
    expect(flag?.closest("[data-slot=marks-lane]")).not.toBeNull();
  });
});
