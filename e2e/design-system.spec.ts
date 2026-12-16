// Code passed to page.evaluate runs in the browser, so it needs the DOM's types.
/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";
import { focusProblems, pageProblems, unnamedControls } from "./a11y.ts";

// The design-system preview, /design-system.html, in the four theme combinations it supports.

const COMBINATIONS = [
  { name: "light", theme: "light", palette: "default" },
  { name: "dark", theme: "dark", palette: "default" },
  { name: "cb-light", theme: "light", palette: "cb" },
  { name: "cb-dark", theme: "dark", palette: "cb" },
] as const;

type Combination = (typeof COMBINATIONS)[number];

const open = async (page: Page, { theme, palette }: Pick<Combination, "theme" | "palette">) => {
  await page.addInitScript(
    ([storedTheme, storedPalette]) => {
      window.localStorage.setItem("megareviewer:theme", JSON.stringify(storedTheme));
      window.localStorage.setItem("megareviewer:diffPalette", JSON.stringify(storedPalette));
    },
    [theme, palette],
  );
  await page.goto("/design-system.html");
  await expect(page.getByRole("heading", { name: "Screens", level: 2 })).toBeVisible();
  // Fonts and syntax colors arrive after the first paint.
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".text-syntax-keyword").first()).toBeVisible();
  // Nothing is mid-landing, so screenshots are of the page at rest.
  await expect(page.locator('[data-landing]:not([data-landing="done"])')).toHaveCount(0);
};

for (const combination of COMBINATIONS) {
  test(`meets the accessibility checks, ${combination.name}`, async ({ page }) => {
    // The focus walk presses Tab through every stop on the page, about 600 of them: CI, running
    // the four at once, has taken 2.5 to over 3 minutes.
    test.setTimeout(360_000);
    await open(page, combination);
    const html = page.locator("html");
    await expect(html).toHaveClass(combination.theme === "dark" ? "dark" : "");
    const focus = await focusProblems(page);
    expect([
      ...(await unnamedControls(page)),
      ...(await pageProblems(page)),
      ...focus.problems,
    ]).toEqual([]);
    // The walk reached the end of the page, not just its first controls.
    expect(focus.stops).toBeGreaterThan(150);
  });

  test(`looks as it did, ${combination.name}`, async ({ page }) => {
    // Fonts render differently on each platform; the baselines are macOS's, checked by CI's
    // macOS job.
    test.skip(process.platform !== "darwin", "baselines are macOS screenshots");
    // CI's Intel Mac takes several times as long as a laptop to draw these sections.
    test.setTimeout(300_000);
    const slow = { timeout: 60_000 };
    await open(page, combination);
    // The tour's cards are colored as they come near the window, each on its own, and skip
    // painting their lines far from it, which a screenshot taller than the window would catch.
    for (const card of await page.locator("#tour [data-slot=hunk-card]").all()) {
      await card.scrollIntoViewIfNeeded();
      await expect(card.locator('[class*="text-syntax-"]').first()).toBeVisible(slow);
    }
    await page.addStyleTag({ content: "#tour * { content-visibility: visible !important; }" });
    // The steps' list sticks under where the window was scrolled to; at its place it's one picture.
    await page.addStyleTag({ content: "#tour [data-slot=tour-step-list] { position: static; }" });
    for (const section of [
      "foundations",
      "screens",
      "tour",
      "flow-paths",
      "main-page",
      "preferences",
    ]) {
      await expect(page.locator(`#${section}`)).toHaveScreenshot(
        `${section}-${combination.name}.png`,
        slow,
      );
    }
  });
}

for (const combination of COMBINATIONS) {
  test(`opens the choice of model, a disabled option focusable with why, ${combination.name}`, async ({
    page,
  }) => {
    await open(page, combination);
    await page.getByRole("button", { name: "Model: Sonnet 5.5" }).first().click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio")).toHaveCount(6);
    // The last option is the API's Opus, which can't run without credentials.
    await page.keyboard.press("End");
    const focused = menu.locator(":focus");
    await expect(focused).toHaveAttribute("aria-disabled", "true");
    await expect(focused).toHaveAccessibleDescription(/^No Anthropic API credentials/);
    expect(await pageProblems(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });
}

test("works from the keyboard", async ({ page }) => {
  await open(page, { theme: "light", palette: "default" });
  const screens = page.locator("#screens");
  const grid = screens.getByRole("grid").nth(1);
  const focused = () =>
    grid.evaluate(
      (element) =>
        document.getElementById(element.getAttribute("aria-activedescendant") ?? "")?.textContent ??
        "",
    );
  const selected = grid.locator("[aria-selected=true]");

  // ↑ ↓ move the line focus; with ⇧ they select.
  await grid.focus();
  expect(await focused()).toContain("unchanged line 15");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toContain("unchanged line 16");
  await expect(selected).toHaveCount(0);
  await page.keyboard.press("Shift+ArrowUp");
  await expect(selected).toHaveCount(2);
});

// The rail is 17rem beside the code above 1024px until it's dragged; under that the tree takes
// the page's width. A row wider than the rail scrolled the tree sideways: a long file name is cut
// at its end, and a long heading goes on under itself.
for (const width of [1440, 1920, 2560]) {
  test(`keeps every tree row inside the rail's width, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await open(page, { theme: "light", palette: "default" });
    const trees = page.locator("[data-slot=many-folders]");
    await expect(trees).toHaveCount(3);
    const overflow = await trees.evaluateAll((boxes) =>
      boxes.map((box) => {
        const viewport = box.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
        if (viewport === null) throw new Error("no tree viewport");
        const right = viewport.getBoundingClientRect().right;
        const rows = [...viewport.querySelectorAll<HTMLElement>("[role=treeitem]")];
        if (rows.length === 0) throw new Error("no tree rows");
        return {
          sideways: viewport.scrollWidth - viewport.clientWidth,
          rows: rows.filter((row) => row.getBoundingClientRect().right > right + 0.5).length,
          wrapped: rows.filter(
            (row) => row.dataset.status !== undefined && row.getBoundingClientRect().height !== 30,
          ).length,
          names: rows.filter((row) => {
            const name = row.querySelector("[data-slot=file-name]");
            return name !== null && name.getBoundingClientRect().width < 24;
          }).length,
        };
      }),
    );
    expect(overflow).toEqual(Array(3).fill({ sideways: 0, rows: 0, wrapped: 0, names: 0 }));
  });
}

// Only the lanes' table and the bow tie's canvas scroll sideways, whatever has the focus.
for (const width of [375, 768, 1024]) {
  test(`keeps the flow paths inside the page, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, { theme: "light", palette: "default" });
    const section = page.locator("#flow-paths");
    for (const name of ["Show the files of services/ under Ends in", "and 2 more in services/"]) {
      await section.getByRole("button", { name }).first().click();
    }
    const wide = await section.evaluate(async (box) => {
      const { right } = box.getBoundingClientRect();
      const out: string[] = [];
      const check = (when: string) => {
        if (box.scrollWidth > box.clientWidth) out.push(`it scrolls sideways ${when}`);
        for (const element of box.querySelectorAll("*")) {
          if (element.parentElement?.closest("[data-slot$=-scroll]")) continue;
          if (element.getBoundingClientRect().right > right + 0.5)
            out.push(`${element.textContent} is past the edge ${when}`);
        }
      };
      check("at rest");
      for (const button of box.querySelectorAll("button")) {
        button.focus();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        check(`on ${button.getAttribute("aria-label") ?? button.textContent}`);
      }
      return out;
    });
    expect(wide).toEqual([]);
  });
}

// At 790px the column reaches partway into a stop, which a focus alone doesn't scroll out.
for (const width of [375, 768, 790, 1024]) {
  test(`never hides a focused stop of the lanes under their first column, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, { theme: "light", palette: "default" });
    const lanes = page.locator("#flow-paths [data-slot=flow-lanes-scroll]");
    const covered = await lanes.evaluate((box) => {
      box.scrollLeft = box.scrollWidth;
      const out: string[] = [];
      for (const button of [...box.querySelectorAll("button")].reverse()) {
        button.focus();
        const at = button.getBoundingClientRect();
        const there = [0.05, 0.5, 0.95].map((across) =>
          document.elementFromPoint(at.left + at.width * across, at.top + at.height / 2),
        );
        const shown = there.some((element) => button.contains(element));
        const covered = there.some((element) => element?.closest("th"));
        if (!shown || covered) out.push(button.textContent ?? "");
      }
      return out;
    });
    expect(covered).toEqual([]);
  });
}

test("stops motion when the reader asks for less", async ({ page }) => {
  const durations = () =>
    page.evaluate(() => {
      const toggle = document.querySelector("[data-slot=toggle-group-item]");
      const skeleton = document.querySelector("[data-slot=skeleton]");
      if (toggle === null || skeleton === null) throw new Error("no toggle or skeleton");
      return {
        transition: getComputedStyle(toggle).transitionDuration,
        animation: getComputedStyle(skeleton).animationDuration,
      };
    });
  await open(page, { theme: "light", palette: "default" });
  expect(await durations()).not.toEqual({ transition: "0s", animation: "0s" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await durations()).toEqual({ transition: "0s", animation: "0s" });
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`Play runs Claude's landing, ${reducedMotion} motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await open(page, { theme: "light", palette: "default" });
    const demo = page
      .locator("[data-landing]")
      .filter({ has: page.getByRole("button", { name: "Play" }) });
    await demo.evaluate((root) => {
      const seen: string[] = [];
      new MutationObserver(() => seen.push(root.getAttribute("data-landing") ?? "")).observe(root, {
        attributes: true,
        attributeFilter: ["data-landing"],
      });
      Object.assign(window, { landingPhases: seen });
    });
    await demo.getByRole("button", { name: "Play" }).click();
    await expect(demo.getByRole("button", { name: /^Reviewing/ })).toBeVisible();
    await expect(demo.locator("[data-slot=point-stepper]")).toBeVisible();
    await expect(demo).toHaveAttribute("data-landing", "done");
    await expect(demo.locator("[data-slot=model-hairline]")).toHaveCount(0);
    const phases: unknown = await page.evaluate(() => Reflect.get(window, "landingPhases"));
    // Under reduced motion every step is an instant change: the landing never plays.
    expect(Array.isArray(phases) && phases.includes("landing")).toBe(reducedMotion !== "reduce");
  });
}

test("the checks catch what they look for", async ({ page }) => {
  await open(page, { theme: "light", palette: "default" });
  await page.evaluate(() => {
    const planted = document.createElement("div");
    planted.innerHTML = `
      <button type="button" id="planted-1"></button>
      <span id="planted-1" style="color: #c8c8c8; background: #ffffff">faint text</span>
      <style>.planted-fill { position: relative; isolation: isolate; background: #ffffff }
        .planted-fill::before { content: ""; position: absolute; inset: 0; z-index: -1; background: #000000 }</style>
      <span class="planted-fill" style="color: #c8c8c8">light on its fill</span>
      <span class="planted-fill" style="color: #333333">dark on its fill</span>
      <span aria-labelledby="planted-missing">dangling</span>
      <div aria-hidden="true"><button type="button">hidden but focusable</button></div>
      <span style="display: inline-flex; gap: 2px">
        <button type="button" style="width: 12px; height: 12px; padding: 0">a</button>
        <button type="button" style="width: 12px; height: 12px; padding: 0">b</button>
      </span>
      <div role="row" style="line-height: 20px">
        <button type="button" data-inline-target style="display: block; height: 20px; padding: 0">7</button>
        <button type="button" data-inline-target style="display: block; height: 20px; padding: 0">8</button>
      </div>
      <div role="row" style="line-height: 10px">
        <button type="button" data-inline-target style="display: block; height: 20px; padding: 0">9</button>
        <button type="button" data-inline-target style="display: block; height: 20px; padding: 0">10</button>
      </div>`;
    document.querySelector("main")?.prepend(planted);
  });
  const found = [...(await unnamedControls(page)), ...(await pageProblems(page))].join("\n");
  expect(found).toContain("button without a name");
  expect(found).toContain('id "planted-1" is used 2 times');
  expect(found).toMatch(/contrast 1\.\d+:1 < 4\.5:1 for <span> "faint text"/);
  // A ::before that fills its element is what the text is read against.
  expect(found).not.toContain("light on its fill");
  expect(found).toMatch(/contrast 1\.\d+:1 < 4\.5:1 for <span> "dark on its fill"/);
  expect(found).toContain('aria-labelledby="planted-missing"');
  expect(found).toContain('focusable inside aria-hidden: <button> "hidden but focusable"');
  expect(found).toMatch(/target 12×12 px with others within 24 px: <button> "a"/);
  // A target as tall as its line of code is inline; one taller than its line isn't.
  expect(found).not.toMatch(/<button> "[78]"/);
  expect(found).toMatch(/with others within 24 px: <button> "9"/);
});
