import type { Page } from "@playwright/test";
import { expect, PR, TOKEN, test } from "./fake-server.ts";

const TITLE = "Add receipt download endpoint, with a tour";

/** Opens a PR from its link, waits for the code's analysis, then asks Claude and waits for it. */
const openReview = async (page: Page, url: string, title: string) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(url);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/review\/a_[0-9a-f]+(\?view=\w+)?$/);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
  await page.getByRole("button", { name: "Request AI review" }).click();
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(0);
  await expect(page.locator("[data-landing]")).toHaveAttribute("data-landing", "done");
};

const layout = (page: Page) => page.locator("[data-slot=review-page]");

test("with the Tour switch off, a run asks for no tour and there's no Tour layout", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("megareviewer:tour", "false");
    window.localStorage.setItem("megareviewer:overview", "true");
    // The data-flow overview, the default, is written by the same pass, so a run would ask for it.
    window.localStorage.setItem("megareviewer:overview-form", JSON.stringify("directories"));
  });
  const run = page.waitForRequest((request) => /\/model$/.test(request.url()));
  await openReview(page, PR.receiptsTour, TITLE);
  expect((await run).postDataJSON()).not.toHaveProperty("tour");
  await page.getByRole("button", { name: "Feature flags" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Tour (preview)" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  const layouts = page.getByRole("group", { name: "Layout" });
  await expect(layouts.getByRole("button", { name: "Overview" })).toBeVisible();
  await expect(layouts.getByRole("button", { name: "Tour" })).toHaveCount(0);
});

test("the steps' titles stay under the bar as the steps scroll, marking the current one", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openReview(page, PR.receiptsTour, TITLE);
  await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Tour" }).click();
  const list = page.getByRole("navigation", { name: "Steps" });
  await expect(list.getByRole("link")).toHaveCount(3);
  const top = (await list.boundingBox())?.y ?? Number.NaN;

  await list.getByRole("link").last().click();
  await expect(page.locator(":focus")).toContainText("Step 3:");
  await expect(list.locator("[aria-current=step]")).toContainText("3");
  // It sticks under the bar rather than scrolling away with the steps.
  const bar = (await page.locator("[data-slot=review-bar]").boundingBox())?.height ?? Number.NaN;
  const stuck = (await list.boundingBox())?.y ?? Number.NaN;
  expect(stuck).toBeLessThan(top);
  expect(Math.abs(stuck - bar)).toBeLessThan(2);
});

for (const theme of ["light", "dark"] as const) {
  test(`walks the tour and back to the code, in ${theme}`, async ({ page }) => {
    await page.addInitScript((chosen) => {
      window.localStorage.setItem("megareviewer:theme", JSON.stringify(chosen));
    }, theme);
    const run = page.waitForRequest((request) => /\/model$/.test(request.url()));
    await openReview(page, PR.receiptsTour, TITLE);
    expect((await run).postDataJSON()).toMatchObject({ tour: true });

    await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Tour" }).click();
    await expect(layout(page)).toHaveAttribute("data-layout", "tour");
    const steps = page.getByRole("region", { name: "Tour steps" });
    await expect(steps.getByRole("heading", { level: 2, name: /^Step \d/ })).toHaveCount(3);
    await expect(
      steps.getByRole("region", { name: "After the tour" }).getByRole("heading", { level: 2 }),
    ).toHaveText(["Findings outside the steps"]);

    // A sentence goes to its step.
    await page.getByRole("navigation", { name: "Steps" }).getByRole("link").nth(2).click();
    await expect(page.locator(":focus")).toContainText("Step 3:");

    // A comment on a step's line is a draft of the review, which the map and Submit review show.
    const first = steps.locator("[data-slot=tour-step]").first();
    const number = first.getByRole("button", { name: /^Comment on line \d+$/ }).first();
    const line = await number.textContent();
    await number.click();
    await first.getByRole("textbox", { name: `Comment on line ${line}` }).fill("Why here?");
    await first.getByRole("button", { name: "Add to review" }).click();

    // Open in code lands on the lines, and Esc comes back to the step.
    await steps.getByRole("button", { name: /^Open src\/services\/receipts\.ts lines/ }).click();
    await expect(layout(page)).toHaveAttribute("data-layout", "map");
    await expect(page.locator("[data-slot=tour-landing]")).toContainText("Tour step 2");
    await expect(page.locator("[data-point-mark=step]").first()).toBeVisible();
    await expect(page.getByLabel("Changes").getByText("Why here?")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(layout(page)).toHaveAttribute("data-layout", "tour");
    await expect(page.locator(":focus")).toContainText("Step 2:");

    await page.getByRole("button", { name: /^Submit review…/ }).click();
    await expect(page.getByRole("dialog", { name: "Submit review" })).toContainText("Why here?");
  });
}

test("lands the review before a tour written after it, which comes in without moving the code", async ({
  page,
  server,
}) => {
  await server.request.post("/__fake/hold-tour");
  await openReview(page, PR.receiptsTour, TITLE);

  // The review has landed; the tour's button keeps its place, disabled, and says why.
  const layouts = page.getByRole("group", { name: "Layout" });
  const tour = layouts.getByRole("button", { name: "Tour" });
  await expect(tour).toHaveAttribute("aria-disabled", "true");
  await expect(tour).toHaveAccessibleDescription("Claude is still writing the tour");
  await tour.hover();
  await expect(
    page.locator("[data-slot=tooltip-content][data-open]", {
      hasText: "Claude is still writing the tour",
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Re-run" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );

  // The code, read further down, stays where it is when the tour comes, and the review doesn't
  // land again.
  const changes = page.getByRole("region", { name: "Changes" });
  const line = changes.locator("[role=row][data-line]", { hasText: "cache.set(order.id" });
  // The landing's cards have taken their size once the page's height holds still.
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  await expect
    .poll(async () => {
      const before = await height();
      await page.waitForTimeout(250);
      return (await height()) === before;
    })
    .toBe(true);
  await line.evaluate((row) => row.scrollIntoView({ block: "center" }));
  await page.evaluate(() => {
    const root = document.querySelector("[data-slot=review-page]");
    const left: string[] = [];
    Reflect.set(window, "landingsLeft", left);
    new MutationObserver((records) => {
      for (const record of records) left.push(record.oldValue ?? "");
    }).observe(root ?? document.body, {
      attributes: true,
      attributeFilter: ["data-landing"],
      attributeOldValue: true,
    });
  });
  const top = (await line.boundingBox())?.y ?? Number.NaN;

  await server.request.post("/__fake/release-tour");
  await expect(tour).not.toHaveAttribute("aria-disabled", "true");
  await expect(layouts.getByRole("status")).toHaveText("The tour is ready");
  // Its count of steps comes with it, and its tint pulses once.
  await expect(tour).toHaveAccessibleDescription("3 steps");
  await expect(tour).toHaveAttribute("data-arrived", "true");
  expect(Math.abs(((await line.boundingBox())?.y ?? Number.NaN) - top)).toBeLessThan(1);
  expect(await page.evaluate(() => Reflect.get(window, "landingsLeft"))).toEqual([]);

  await tour.click();
  await expect(layout(page)).toHaveAttribute("data-layout", "tour");
  await expect(
    page.getByRole("region", { name: "Tour steps" }).getByRole("heading", { name: /^Step \d/ }),
  ).toHaveCount(3);
});

/** Opens a PR from its link, waits for the code's analysis, then asks Claude, without waiting. */
const askForReview = async (page: Page, url: string, title: string) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(url);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/review\/a_[0-9a-f]+(\?view=\w+)?$/);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
  await page.getByRole("button", { name: "Request AI review" }).click();
};

test("opens the tour by itself once the review has ended, not while the findings are written", async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await server.request.post("/__fake/hold-findings");
  await askForReview(page, PR.receiptsTour, TITLE);

  // The tour arrives while the review runs, and the page, left alone, stays where it is.
  const tour = page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Tour" });
  await expect(tour).not.toHaveAttribute("aria-disabled", "true");
  await expect(tour).toHaveAttribute("data-arrived", "true");
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(1);
  await expect(layout(page)).toHaveAttribute("data-layout", "map");
  await expect(tour).toHaveAttribute("aria-pressed", "false");

  // The review ends: the tour opens at its top with the review in it.
  await server.request.post("/__fake/release-findings");
  await expect(layout(page)).toHaveAttribute("data-layout", "tour");
  await expect(page).toHaveURL(/\?view=tour$/);
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(0);
  await expect(tour).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-slot=understand]")).toHaveAttribute("data-opened", "by-itself");
  expect(await page.evaluate(() => localStorage.getItem("megareviewer:review-layout"))).toBeNull();
  const steps = page.getByRole("region", { name: "Tour steps" });
  await expect(steps.getByRole("heading", { level: 2, name: /^Step \d/ })).toHaveCount(3);
  await expect(steps.locator("[data-slot=tour-point]").first()).toBeVisible();
  await expect(layout(page)).toHaveAttribute("data-landing", "done");

  // Back is the code, with the review's findings at rest.
  await page.goBack();
  await expect(layout(page)).toHaveAttribute("data-layout", "map");
  await expect(page.locator("[data-slot=point-fold]").first()).toBeVisible();
});

test("opens a tour written after the review, asked for from further down the code", async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await server.request.post("/__fake/hold-tour");
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(PR.receiptsTour);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
  // Scrolled before asking, which isn't touching the page since the request.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const asked = await page.evaluate(() => window.scrollY);
  // Clicked where it is: a click that scrolls to the sticky bar moves the window to the bar's own
  // place. The fake model can answer before a read after the click returns, so it's read before.
  await page.getByRole("button", { name: "Request AI review" }).dispatchEvent("click");

  // The review lands in the code, and the window moves to keep the code read where it was.
  await expect(page.locator("[data-slot=point]").first()).toBeAttached();
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(0);
  await expect(layout(page)).toHaveAttribute("data-landing", "done");
  await expect(layout(page)).toHaveAttribute("data-layout", "map");
  expect(await page.evaluate(() => window.scrollY)).not.toBe(asked);

  await server.request.post("/__fake/release-tour");
  await expect(layout(page)).toHaveAttribute("data-layout", "tour");
  await expect(page.locator("[data-slot=understand]")).toHaveAttribute("data-opened", "by-itself");
  await expect(
    page.getByRole("region", { name: "Tour steps" }).locator("[data-slot=tour-point]").first(),
  ).toBeVisible();
});

test("only brings the Tour button when the page was scrolled since the request", async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await server.request.post("/__fake/hold-findings");
  await server.request.post("/__fake/hold-tour");
  await askForReview(page, PR.receiptsTour, TITLE);
  const tour = page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Tour" });
  await expect(tour).toHaveAttribute("aria-disabled", "true");
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 300);
  await server.request.post("/__fake/release-tour");

  await expect(tour).not.toHaveAttribute("aria-disabled", "true");
  await expect(tour).toHaveAttribute("data-arrived", "true");
  await expect(layout(page)).toHaveAttribute("data-layout", "map");

  await server.request.post("/__fake/release-findings");
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(0);
  await expect(layout(page)).toHaveAttribute("data-landing", "done");
  await expect(layout(page)).toHaveAttribute("data-layout", "map");
  await expect(page.locator("[data-slot=point-fold]").first()).toBeVisible();
});
