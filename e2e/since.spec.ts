import type { Page } from "@playwright/test";
import { z } from "zod";
import { expect, type FakeServer, PR, TOKEN, test } from "./fake-server.ts";

const TITLE = "Add receipt download endpoint";

/** Analyzes a PR from its link, without Claude, and waits until the review is complete. */
const openReview = async (page: Page, url: string) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(url);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
};

/** Analyzes the PR again, at the head its host has now, and opens it. */
const reanalyze = async (page: Page, server: FakeServer) => {
  const started = await server.request.post("/api/analyses", { data: { url: PR.smallFeature } });
  const { analysisId } = z.object({ analysisId: z.string() }).parse(await started.json());
  await page.goto(`/review/${analysisId}`);
  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
};

const card = (page: Page, path: string) =>
  page.locator(`[aria-label=Changes] [data-slot=file-card][data-path="${path}"]`);

test.use({ ai: false });

test("since your review shows what a push changed, and switching keeps the place", async ({
  page,
  server,
}) => {
  await openReview(page, PR.smallFeature);
  const bar = page.locator("[data-slot=review-bar]");
  // Nothing reviewed yet: no switch.
  await expect(bar.getByRole("group", { name: "Changes shown" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Approve" }).click();
  await expect(bar.getByRole("button", { name: "Revoke approval" })).toBeVisible();

  const pushed = await server.request.post("/__fake/push", { data: { url: PR.smallFeature } });
  expect(pushed.ok()).toBe(true);
  await reanalyze(page, server);

  const config = card(page, "config/app.yaml");
  const receipts = card(page, "src/services/receipts.ts");
  const since = bar.getByRole("button", { name: "Since your review, 1 change" });
  const all = bar
    .getByRole("group", { name: "Changes shown" })
    .getByRole("button", { name: "All" });
  await expect(since).toBeVisible();

  // From a hunk only All shows, Since your review lands on the next one it shows.
  await config.scrollIntoViewIfNeeded();
  await since.click();
  await expect(page).toHaveURL(/\?view=since$/);
  await expect(config).toHaveCount(0);
  await expect(receipts).toBeInViewport();
  // Read against what the reviewer saw: the push's note is the one added line.
  await expect(receipts.getByRole("button", { name: "Against your last review" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // From a hunk both show, All stays on it.
  await all.click();
  await expect(page).toHaveURL(/\?view=code$/);
  await expect(config).toBeVisible();
  await expect(receipts).toBeInViewport();

  // Back and a reload keep the view.
  await page.goBack();
  await expect(page).toHaveURL(/\?view=since$/);
  await expect(config).toHaveCount(0);
  await page.reload();
  await expect(since).toHaveAttribute("aria-pressed", "true");
  await expect(config).toHaveCount(0);
});

test("a re-analysis of the same diff shows no switch", async ({ page, server }) => {
  await openReview(page, PR.smallFeature);
  const bar = page.locator("[data-slot=review-bar]");
  await bar.getByRole("button", { name: "Approve" }).click();
  await expect(bar.getByRole("button", { name: "Revoke approval" })).toBeVisible();
  // A rebase: a new head, the same changes.
  const moved = await server.request.post("/__fake/set-head", {
    data: { url: PR.smallFeature, headSha: "6".repeat(40) },
  });
  expect(moved.ok()).toBe(true);
  await reanalyze(page, server);
  await expect(card(page, "config/app.yaml")).toBeVisible();
  // Its place, kept while the delta is read, goes once it answers none.
  await expect(page.locator("[data-slot=since-switch]")).toHaveCount(0);
});
