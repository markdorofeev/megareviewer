import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HunkId } from "../../../../src/domain/diff/index.ts";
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
  const marked = (container: HTMLElement) =>
    container.querySelector<HTMLElement>("[data-point-mark]");

  it("is a bar on the code side of the number beside the code, which it leaves neutral", () => {
    const { container } = render(
      <DiffLine line={line({ kind: "add", oldNo: null, newNo: 7 })} pointKind="blocking" />,
    );
    const [old, number, code] = cells(container);
    expect(marked(container)).toBe(number);
    expect(number?.dataset.pointMark).toBe("blocking");
    expect(number?.nextElementSibling?.textContent).toBe("+");
    expect(number?.className).toContain("before:right-0");
    expect(number?.className).toContain("before:w-[3px]");
    expect(old?.dataset.pointMark).toBeUndefined();
    for (const cell of [old, number]) {
      expect(cell?.className).not.toMatch(
        /(^| )(bg|text)-(finding|primary|ai-soft|muted)|font-medium|before:inset-0|isolate/,
      );
      expect(cell?.className).toContain("text-diff-gutter-fg");
      expect(cell?.className).toContain("bg-diff-add-bg");
    }
    expect(code?.dataset.slot).toBe("line-code");
  });

  it("keeps the same room between a number and the bar, marked or not, for five digits", () => {
    const of = (kind: LineMarkKind | null) =>
      cells(render(<DiffLine line={line({ newNo: 12_345 })} pointKind={kind} />).container).slice(
        0,
        2,
      );
    for (const cell of [...of(null), ...of("major")]) {
      expect(cell.className.split(" ")).toEqual(expect.arrayContaining(["w-12.5", "pr-3"]));
    }
  });

  it("leaves the row as wide as its numbers, marker and code, with nothing before the numbers", () => {
    const { container } = render(<DiffLine line={line()} pointKind="major" />);
    const row = container.querySelector("[role=row]");
    expect(row?.firstElementChild).toBe(cells(container)[0]);
    expect(container.querySelector("[data-slot=marks-lane]")).toBeNull();
  });

  it("is on the number of the old half in the old side of a split", () => {
    const { container } = render(
      <DiffLine
        line={line({ kind: "del", oldNo: 6, newNo: null })}
        layout="split-old"
        pointKind="major"
      />,
    );
    expect(cells(container).map((cell) => cell.textContent)).toEqual(["6", expect.any(String)]);
    expect(marked(container)).toBe(cells(container)[0]);
    expect(marked(container)?.className).toContain("bg-diff-del-bg");
  });

  it("is on the new number only, unified, on a removed line too", () => {
    const { container } = render(
      <DiffLine line={line({ kind: "del", oldNo: 6, newNo: null })} pointKind="minor" />,
    );
    expect(cells(container).indexOf(marked(container) ?? container)).toBe(1);
    expect(container.querySelectorAll("[data-point-mark]")).toHaveLength(1);
  });

  it("has a bar in the finding's amber whatever its severity, grey for a mismatch or a step", () => {
    const of = (kind: LineMarkKind) =>
      marked(render(<DiffLine line={line()} pointKind={kind} />).container)?.className ?? "";
    for (const severity of ["blocking", "major", "minor"] as const) {
      expect(of(severity)).toContain("before:bg-finding");
    }
    expect(of("mismatch")).toContain("before:bg-muted-foreground");
    expect(of("step")).toContain("before:bg-muted-foreground");
    const plain = render(<DiffLine line={line()} />).container;
    expect(marked(plain)).toBeNull();
    for (const cell of cells(plain)) expect(cell.className).not.toContain("before:");
  });

  it("draws no glyph, bug or step number on the row", () => {
    for (const kind of ["blocking", "mismatch", "step"] as const) {
      const { container } = render(<DiffLine line={line()} pointKind={kind} />);
      expect(
        container.querySelector("[data-slot=finding-flag], [data-slot=step-number], svg"),
      ).toBeNull();
      expect(container.textContent).not.toMatch(/[■▲●]/);
    }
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
  const numbered = (overrides: Partial<ViewLine> = {}, pointKind: LineMarkKind | null = null) => {
    const { container } = render(
      <DiffLine
        line={line(overrides)}
        pointKind={pointKind}
        numberButton={{ side: "new", label: "Comment on line 7", onClick: () => {} }}
      />,
    );
    const button = container.querySelector("button");
    if (button === null) throw new Error("no number button");
    return {
      row: container.querySelector("[role=row]"),
      classes: button.className.split(" "),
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

  it("has no plus from 1,000, where the cell has no room for it beside the digits", () => {
    expect(numbered({ newNo: 1_000 }).classes.filter((one) => one.includes("content"))).toEqual([]);
    expect(numbered({ newNo: 999 }).classes).toContain(plusOnRow);
  });

  it("shows the plus on a marked line too, with the bar on the cell beside the button", () => {
    const { classes, row } = numbered({}, "major");
    expect(classes).toContain(plusOnRow);
    expect(classes.filter((one) => one.startsWith("before:bg-"))).toEqual([]);
    expect(row?.querySelector("[data-point-mark] > button")).not.toBeNull();
  });
});
