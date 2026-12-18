#!/usr/bin/env node
/**
 * Recomputes WCAG 2.x contrast for the key token pairs straight from
 * globals.css and exits 1 if any pair drops below its target.
 * Usage: node scripts/check-contrast.mjs [path/to/globals.css]
 * Runs as `pnpm check:contrast`, in CI with the other checks.
 */
import fs from "node:fs";

const file = process.argv[2] ?? new URL("../web/src/styles/globals.css", import.meta.url).pathname;
const css = fs.readFileSync(file, "utf8");

function block(selectorStart) {
  const i = css.indexOf(selectorStart);
  if (i < 0) throw new Error(`Selector not found: ${selectorStart}`);
  const body = css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]),
  );
}

// Tokens mixed from two others in @theme, as `--color-x: color-mix(in srgb, var(--a) 72%, var(--b))`.
const MIXES = [
  ...css.matchAll(
    /--color-([\w-]+):\s*color-mix\(in srgb, var\(--([\w-]+)\) (\d+)%, var\(--([\w-]+)\)\)/g,
  ),
].map(([, name, a, percent, b]) => [name, a, Number(percent) / 100, b]);
const mix = (a, b, share) => {
  const channels = (hex) => [16, 8, 0].map((shift) => (parseInt(hex.slice(1), 16) >> shift) & 255);
  const [x, y] = [channels(a), channels(b)];
  return `#${x
    .map((value, at) => Math.round(value * share + y[at] * (1 - share)))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
};
const withMixes = (theme) => ({
  ...theme,
  ...Object.fromEntries(MIXES.map(([name, a, share, b]) => [name, mix(theme[a], theme[b], share)])),
});

const light = withMixes(block(":root {"));
const dark = withMixes({ ...block(":root {"), ...block(".dark {") });
const cbLight = withMixes({ ...block(":root {"), ...block('[data-diff-palette="cb"] {') });
const cbDark = withMixes({
  ...block(":root {"),
  ...block(".dark {"),
  ...block('.dark[data-diff-palette="cb"]'),
});

const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

// What the rail on a tour step's lines stands between: the number cell, on its row's tint or the
// plain gutter, and the marker column, on the row's tint.
const RAIL_SURFACES = ["diff-add-bg", "diff-del-bg", "diff-gutter-bg", "background"];

// [label, foreground token, background token, target]
const PAIRS = [
  // hunk: the main page: its text on the page, the field's and squares' borders, the busiest
  // day's dot, and the Connections button's tones.
  ["Text on the main page", "foreground", "surface-subtle", 4.5],
  ["Secondary text on the main page", "muted-foreground", "surface-subtle", 4.5],
  ["Input border on card (non-text)", "input", "card", 3],
  ["Primary border on card (non-text)", "primary", "card", 3],
  ["Busiest day's dot (non-text)", "primary-foreground", "primary", 3],
  // A connection with an issue is a neutral chip: amber is a finding's.
  ["Connections with an issue", "foreground", "muted", 4.5],
  ["Connections with an issue, its border and bar (non-text)", "muted-foreground", "muted", 3],
  ["Connections button with an issue, its border (non-text)", "muted-foreground", "background", 3],
  ["Connections failing", "destructive", "review-changes-bg", 4.5],
  ["Connected check", "ci-success", "background", 3],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [
    `Avatar ${n} initials`,
    `avatar-${n}-fg`,
    `avatar-${n}-bg`,
    4.5,
  ]),
  ["Body text", "foreground", "background", 4.5],
  ["Secondary text", "muted-foreground", "background", 4.5],
  ["Secondary on muted", "muted-foreground", "muted", 4.5],
  // A segmented control's track and thumb: the layouts' switch, All and Since your review.
  ["Segmented option on its track", "muted-foreground", "muted", 4.5],
  ["Segmented choice on its thumb", "foreground", "card", 4.5],
  ["Segmented thumb's ring on its track (non-text)", "muted-foreground", "muted", 3],
  ["Count pill's number", "background", "foreground", 4.5],
  ["Count pill on the track (non-text)", "foreground", "muted", 3],
  ["Count pill on the thumb (non-text)", "foreground", "card", 3],
  // A thread's fix check: addressed a solid pill in inverted ink, the others outlined in the
  // foreground, on Your comments' card and on a thread's; a check that failed a neutral strip.
  ["Addressed pill's word", "background", "foreground", 4.5],
  ["Addressed pill on a card (non-text)", "foreground", "card", 3],
  ["Addressed pill on a thread (non-text)", "foreground", "thread-bg", 3],
  ["Outlined verdict's word and border on a card", "foreground", "card", 4.5],
  ["Outlined verdict's word and border on a thread", "foreground", "thread-bg", 4.5],
  ["Outlined verdict on a hovered row", "foreground", "muted", 4.5],
  ["Couldn't check strip", "foreground", "muted", 4.5],
  ["Couldn't check strip's border on a card (non-text)", "muted-foreground", "card", 3],
  ["A check's facts on a card", "muted-foreground", "card", 4.5],
  ["A check's facts on a thread", "muted-foreground", "thread-bg", 4.5],
  ["Primary button", "primary-foreground", "primary", 4.5],
  ["Link / accent text", "primary", "background", 4.5],
  ["Code on added line", "foreground", "diff-add-bg", 4.5],
  ["Code on added word", "foreground", "diff-add-word", 4.5],
  ["Code on removed line", "foreground", "diff-del-bg", 4.5],
  ["Code on removed word", "foreground", "diff-del-word", 4.5],
  ["+ marker", "diff-add-fg", "diff-add-bg", 4.5],
  ["− marker", "diff-del-fg", "diff-del-bg", 4.5],
  // hunk: a line's number is neutral on every line, on its row's own tint.
  ["Number on an added line", "diff-gutter-fg", "diff-add-bg", 4.5],
  ["Number on a removed line", "diff-gutter-fg", "diff-del-bg", 4.5],
  ["Line numbers", "diff-gutter-fg", "diff-gutter-bg", 4.5],
  ["Hunk header", "diff-hunk-fg", "diff-hunk-bg", 4.5],
  // hunk: every syntax color on every line and word tint, since a changed word can be any token.
  ...[
    "syntax-keyword",
    "syntax-string",
    "syntax-function",
    "syntax-comment",
    "syntax-number",
    "syntax-decorator",
    "syntax-attribute",
  ].flatMap((token) =>
    ["background", "diff-add-bg", "diff-add-word", "diff-del-bg", "diff-del-word"].map(
      (surface) => [`${token} on ${surface}`, token, surface, 4.5],
    ),
  ),
  ["Approved badge", "review-approved", "review-approved-bg", 4.5],
  // hunk: the bar's AI controls, tinted at rest, hovered and pressed, and Approve filled green.
  ...["ai-soft-bg", "ai-soft-hover", "ai-soft-active"].map((surface) => [
    `AI label on ${surface}`,
    "primary",
    surface,
    4.5,
  ]),
  ["AI label on card", "primary", "card", 4.5],
  // Its border carries the highlight in every state: the primary against the bar and the header.
  ["AI control's border on the bar (non-text)", "primary", "background", 3],
  ["AI control's border on its tint (non-text)", "primary", "ai-soft-bg", 3],
  // Request AI review before a run: its gradient border's accent end and its sparkle.
  ["AI invite border's accent end (non-text)", "ai-accent", "background", 3],
  ["AI invite sparkle (non-text)", "ai-accent", "ai-soft-bg", 3],
  // The tour: a box on it, the current one and its pill, a finding's chip, a step's lines
  // marked in the map and the label over them, and the ledger's counts on its cards.
  ["Tour box name", "foreground", "background", 4.5],
  ["Tour box number", "muted-foreground", "background", 4.5],
  ["Tour box number's ring (non-text)", "input", "background", 3],
  ["Tour box name on hover", "foreground", "surface-row", 4.5],
  ["Tour box number on hover", "muted-foreground", "surface-row", 4.5],
  ["Current tour box border (non-text)", "primary", "background", 3],
  ["Current step pill and filled number", "primary-foreground", "primary", 4.5],
  ["Box off the tour, dashed (non-text)", "input", "background", 3],
  ["Finding chip", "review-changes", "review-changes-bg", 4.5],
  ["Step line's number in the map", "primary", "ai-soft-bg", 4.5],
  ["Step line's rail (non-text)", "primary", "ai-soft-bg", 3],
  ["Tour landing strip", "foreground", "muted", 4.5],
  // A point's conversation: the question quoted, the answer's code spans and why it failed.
  ["Question in a conversation", "muted-foreground", "surface-subtle", 4.5],
  ["Claude named on its answer", "muted-foreground", "surface-subtle", 4.5],
  ["Answer in a conversation", "foreground", "surface-subtle", 4.5],
  ["Code span in an answer", "foreground", "muted", 4.5],
  ["Answer that failed", "destructive", "surface-subtle", 4.5],
  ["Ledger + lines on card", "stat-add", "card", 4.5],
  ["Ledger − lines on card", "stat-del", "card", 4.5],
  ...["review-approved", "review-approved-hover", "review-approved-active"].map((surface) => [
    `Approve label on ${surface}`,
    "primary-foreground",
    surface,
    4.5,
  ]),
  ["Approve fill on background (non-text)", "review-approved", "background", 3],
  ["Changes requested badge", "review-changes", "review-changes-bg", 4.5],
  ["Pending badge", "muted-foreground", "muted", 4.5],
  // A warning: a neutral strip, its border set apart from the page, a card or a dialog.
  ["Warning strip text", "foreground", "muted", 4.5],
  ...["background", "card", "popover"].map((surface) => [
    `Warning strip border on ${surface} (non-text)`,
    "muted-foreground",
    surface,
    3,
  ]),
  ["Intent mismatch chip", "foreground", "muted", 4.5],
  ["Open PR badge", "foreground", "secondary", 4.5],
  ["Merged PR badge", "foreground", "secondary", 4.5],
  // hunk: the CI summary and reviewers' marks in the header, on the page's background.
  ["CI passed on background", "ci-success", "background", 4.5],
  ["CI failed on background", "ci-failure", "background", 4.5],
  ["CI running on background", "foreground", "background", 4.5],
  ["CI skipped on background", "ci-skipped", "background", 4.5],
  ["Approved mark (non-text)", "review-approved", "background", 3],
  ["Changes mark (non-text)", "review-changes", "background", 3],
  ["Commented mark (non-text)", "review-commented", "background", 3],
  ["Input border (non-text)", "input", "background", 3],
  ["Focus ring (non-text)", "ring", "background", 3],
  // hunk: what the review components put where: counts and headings on the page, cards
  // and the active or hovered tree row (surface-row), muted text on gaps between hunks.
  ["+ count on background", "diff-add-fg", "background", 4.5],
  ["+ count on card", "diff-add-fg", "card", 4.5],
  ["+ count on active row", "diff-add-fg", "surface-row", 4.5],
  ["− count on background", "diff-del-fg", "background", 4.5],
  ["− count on card", "diff-del-fg", "card", 4.5],
  ["− count on active row", "diff-del-fg", "surface-row", 4.5],
  ["Section heading on background", "diff-hunk-fg", "background", 4.5],
  ["Section heading on card", "diff-hunk-fg", "card", 4.5],
  ["Section heading on active row", "diff-hunk-fg", "surface-row", 4.5],
  ["Gap text", "muted-foreground", "surface-subtle", 4.5],
  ["Error on a fold", "destructive", "surface-subtle", 4.5],
  ["Muted text on directory hover", "muted-foreground", "accent", 4.5],
  ["Active row bar (non-text)", "primary", "surface-row", 3],
  ["Text on active row", "foreground", "surface-row", 4.5],
  ["Muted file name on hovered row", "muted-foreground", "surface-row", 4.5],
  // hunk: the file tree's rows, resting, hovered and current: names by status, extensions, counts
  // and marks. Its icons are IntelliJ IDEA's, decorative and carrying no status.
  ...[
    ["resting", "background"],
    ["hovered", "surface-row"],
    ["current", "diff-hunk-bg"],
  ].flatMap(([row, fill]) => [
    [`File name on ${row} row`, "foreground", fill, 4.5],
    [`New file name on ${row} row`, "diff-add-fg", fill, 4.5],
    [`Deleted file name on ${row} row`, "diff-del-fg", fill, 4.5],
    [`New file extension on ${row} row`, "file-ext-add", fill, 4.5],
    [`Deleted file extension on ${row} row`, "file-ext-del", fill, 4.5],
    [`Extension, folder path and counts on ${row} row`, "muted-foreground", fill, 4.5],
    [`+ lines on ${row} row`, "stat-add", fill, 4.5],
    [`− lines on ${row} row`, "stat-del", fill, 4.5],
    [`Finding dot on ${row} row (non-text)`, "finding", fill, 3],
    [`Focus outline on ${row} row (non-text)`, "ring", fill, 3],
  ]),
  ["Current row bar (non-text)", "primary", "diff-hunk-bg", 3],
  ["Pressed filter in the tree", "foreground", "secondary", 4.5],
  ["Directory name on hover", "foreground", "accent", 4.5],
  // hunk: the focused diff line's 3px bar, over the gutter of each kind of line.
  // hunk: a text field's focus outline in the code, in the foreground: on the field, and on the
  // card or thread around it.
  ...["background", "card", "thread-bg"].map((surface) => [
    `Text field's focus in the code on ${surface} (non-text)`,
    "foreground",
    surface,
    3,
  ]),
  ["Focused line bar on diff-gutter-bg (non-text)", "ring", "diff-gutter-bg", 3],
  ["Focused line bar on diff-add-bg (non-text)", "ring", "diff-add-bg", 3],
  ["Focused line bar on diff-del-bg (non-text)", "ring", "diff-del-bg", 3],
  // hunk: the plus a line's number shows while the pointer is on its row.
  ...["diff-gutter-bg", "diff-add-bg", "diff-del-bg"].map((cell) => [
    `Comment plus on ${cell} (non-text)`,
    "muted-foreground",
    cell,
    3,
  ]),
  // hunk: a file's status chip: new, deleted or renamed, on its own tint.
  ["New file chip", "diff-add-fg", "diff-add-bg", 4.5],
  ["Deleted file chip", "diff-del-fg", "diff-del-bg", 4.5],
  // hunk: a selected tab or toggle is told by its border on the muted track.
  ["Selected segment border (non-text)", "muted-foreground", "muted", 3],
  ["Pressed toggle border (non-text)", "muted-foreground", "background", 3],
  // hunk: risk classes. A bar on its own tint is under 3:1 for logic in light, so bars sit on
  // background or card only.
  // hunk: a pressed chip in the review bar is told by its border, in its text's color.
  ["Pressed chip border (non-text)", "foreground", "background", 3],
  ["Finding's type chip", "foreground", "secondary", 4.5],
  ["Logic label on its tint", "risk-logic", "risk-logic-bg", 4.5],
  ["Logic label on card", "risk-logic", "card", 4.5],
  ["Logic bar on background (non-text)", "risk-logic-solid", "background", 3],
  ["Logic bar on card (non-text)", "risk-logic-solid", "card", 3],
  ["Mechanical label on its tint", "risk-mechanical", "risk-mechanical-bg", 4.5],
  ["Mechanical label on card", "risk-mechanical", "card", 4.5],
  // hunk: review threads and drafts. Their 3px bar says the state, beside a word that says it too.
  ["Thread text", "foreground", "thread-bg", 4.5],
  ["Thread time and labels", "muted-foreground", "thread-bg", 4.5],
  ["Thread error", "destructive", "thread-bg", 4.5],
  ["Resolved label on thread", "review-approved", "thread-bg", 4.5],
  ["Suggested change title", "muted-foreground", "thread-bg", 4.5],
  ["Draft comment bar (non-text)", "muted-foreground", "thread-bg", 3],
  ["Draft chip", "muted-foreground", "muted", 4.5],
  ["Draft comment border in the publish dialog (non-text)", "muted-foreground", "popover", 3],
  ["Draft comment border in the submit panel (non-text)", "muted-foreground", "surface-subtle", 3],
  // hunk: Claude's points on the lines, a finding in its amber whatever its severity, a mismatch's
  // in grey.
  ...[
    ["Finding", "finding", "finding-bg"],
    ["Mismatch", "muted-foreground", "muted"],
  ].flatMap(([name, color, tint]) => [
    [`${name} point's label on its card`, color, "thread-bg", 4.5],
    [`${name} point's bar on its card (non-text)`, color, "thread-bg", 3],
    [`${name} point's glyph in the review bar (non-text)`, color, "background", 3],
    // Before the pager's first step: how many findings are of the severity, and Start on its tint.
    [`${name} count in the review bar`, color, "background", 4.5],
    [`${name} Start in the review bar`, name === "Mismatch" ? "foreground" : color, tint, 4.5],
    [`${name} point's glyph in the list (non-text)`, color, "popover", 3],
  ]),
  // A tour step's lines: a neutral rail.
  ...RAIL_SURFACES.map((surface) => [
    `Step rail on ${surface} (non-text)`,
    "muted-foreground",
    surface,
    3,
  ]),
  ["Open thread bar (non-text)", "foreground", "thread-bg", 3],
  ["Resolved thread bar (non-text)", "review-approved", "thread-bg", 3],
  ["Outdated thread bar (non-text)", "muted-foreground", "thread-bg", 3],
  // Major and minor are their glyph and word in amber on the card; blocking is a filled chip.
  ["Blocking chip", "finding-foreground", "finding", 4.5],
  ["Finding chip in the tour", "finding", "finding-bg", 4.5],
  // hunk: the preferences page: the current scope's row, the proposals' AI tint, the kind's
  // segment and chip, the form over its limit, and the repository's tooltip.
  ["Current scope's name", "foreground", "secondary", 4.5],
  ["Current scope's count", "muted-foreground", "secondary", 4.5],
  ["Current Suggestions count", "muted-foreground", "secondary", 4.5],
  ["Current scope's bar (non-text)", "primary", "secondary", 3],
  ["Hovered Suggestions count", "muted-foreground", "surface-row", 4.5],
  ["Highlighted scope option's count", "muted-foreground", "accent", 4.5],
  ["Proposal's evidence on its card", "muted-foreground", "card", 4.5],
  ["Proposal's text on its card", "foreground", "card", 4.5],
  ["Kind chip", "secondary-foreground", "secondary", 4.5],
  ["Chosen kind's ring (non-text)", "foreground", "secondary", 3],
  ["Unchosen kind on card", "muted-foreground", "card", 4.5],
  ["Over the limit on card", "destructive", "card", 4.5],
  ["Invalid field's outline (non-text)", "destructive", "card", 3],
  ["Switched-off track on card (non-text)", "input", "card", 3],
  ["Tooltip", "background", "foreground", 4.5],
  // The mechanical bar is decoration: mechanical changes are collapsed rows that say so in words,
  // and the grey is meant to recede. Its label and glyph carry the meaning.
];

// [label, fill token, surface token]: a fill that marks a row has to differ from what it sits on,
// or only its bar is left. In dark, the active row's fill once matched the page.
const FILLS = [
  ["Active tree row on background", "surface-row", "background"],
  ["Active tree row on card", "surface-row", "card"],
];

// Each activity level lies further from the card than the one before, so the shades read in order.
const LADDERS = [
  ["Review activity levels", ["card", "activity-1", "activity-2", "activity-3", "primary"]],
];

let failed = 0;
for (const [name, theme] of [
  ["light", light],
  ["dark", dark],
  ["cb-light", cbLight],
  ["cb-dark", cbDark],
]) {
  for (const [label, fg, bg, target] of PAIRS) {
    if (!theme[fg] || !theme[bg]) throw new Error(`Missing token ${fg} or ${bg} in ${name}`);
    const r = ratio(theme[fg], theme[bg]);
    if (r < target) {
      failed++;
      console.error(
        `FAIL ${name.padEnd(8)} ${label}: ${r.toFixed(2)}:1 < ${target}:1 (--${fg} on --${bg})`,
      );
    }
  }
  for (const [label, steps] of LADDERS) {
    const distances = steps.map((token) => ratio(theme[token], theme[steps[0]]));
    if (distances.some((distance, index) => index > 0 && distance <= distances[index - 1])) {
      failed++;
      console.error(`FAIL ${name.padEnd(8)} ${label}: not in order of contrast with --${steps[0]}`);
    }
  }
  for (const [label, fill, surface] of FILLS) {
    if (!theme[fill] || !theme[surface])
      throw new Error(`Missing token ${fill} or ${surface} in ${name}`);
    if (theme[fill].toLowerCase() === theme[surface].toLowerCase()) {
      failed++;
      console.error(`FAIL ${name.padEnd(8)} ${label}: --${fill} is --${surface}'s color`);
    }
  }
}
if (failed) process.exit(1);
console.log(
  `All ${(PAIRS.length + FILLS.length + LADDERS.length) * 4} contrast checks pass (light, dark, color-blind light, color-blind dark).`,
);
