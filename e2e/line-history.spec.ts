import type { Page } from "@playwright/test";
import { z } from "zod";
import { expect, type FakeServer, PR, TOKEN, test } from "./fake-server.ts";

const TITLE = "Add receipt download endpoint, with line history";
const FINDING = "Lifts the rate limit a fix set against bot signups";
const FIX = "88a1c0d";

const turnOnLineHistory = async (page: Page) => {
  await page.goto(`/preferences?token=${TOKEN}`);
  await page
    .getByRole("navigation", { name: "Scopes" })
    .getByRole("button", { name: /Feature flags/ })
    .click();
  const saved = page.waitForResponse((one) => one.url().includes("/api/feature-flags/"));
  await page.getByRole("switch", { name: "Line history" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole("switch", { name: "Line history" })).toBeChecked();
};

/** Opens the PR's review and waits until the code's analysis is complete. */
const openReview = async (page: Page): Promise<string> => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(PR.receiptsHistory);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page).toHaveURL(/\/review\/a_[0-9a-f]+(\?view=\w+)?$/);
  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
  const id = /\/review\/(a_[0-9a-f]+)/.exec(page.url())?.[1];
  if (id === undefined) throw new Error(`No analysis ID in ${page.url()}`);
  return id;
};

/** The part of GET /api/analyses/:id these tests read. */
const HistoryOfView = z.object({
  lineHistory: z.object({ read: z.object({ state: z.string() }) }).nullable(),
});

const historyOf = async (server: FakeServer, id: string) =>
  HistoryOfView.parse(await (await server.request.get(`/api/analyses/${id}`)).json()).lineHistory;

/** A run never waits for history, so the test does, to know what the run is given. */
const historyRead = (server: FakeServer, id: string) =>
  expect.poll(async () => (await historyOf(server, id))?.read.state ?? null).toBe("read");

const requestAiReview = async (page: Page) => {
  await page.getByRole("button", { name: "Request AI review" }).click();
  await expect(page.getByRole("article", { name: FINDING })).toBeVisible();
  await expect(page.locator("[data-landing]")).toHaveAttribute("data-landing", "done");
};

test("with the flag on, a finding cites the fix whose line it rewrites, and Run details shows the history", async ({
  page,
  server,
}) => {
  await turnOnLineHistory(page);
  const id = await openReview(page);
  await historyRead(server, id);
  await requestAiReview(page);

  const cited = page.getByRole("article", { name: FINDING }).locator("[data-slot=point-history]");
  await expect(cited).toHaveText(
    `From SHOP-88: Bots flooded sign-in while the rate limit was 600 · ${FIX}`,
  );
  await expect(cited.getByRole("link", { name: "SHOP-88" })).toHaveAttribute(
    "href",
    "https://example.atlassian.net/browse/SHOP-88",
  );
  await expect(cited.getByRole("link", { name: FIX })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/acme\/billing\/commit\/88a1c0de/,
  );
  await expect(page.getByText(/ with line history$/)).toBeVisible();

  await page.getByRole("button", { name: "Run details…" }).click();
  const history = page.getByRole("dialog").getByRole("region", { name: "Line history" });
  await expect(history).toContainText("Line history from /home/lee/code/billing at 307ac3d");
  await expect(history).toContainText("1 hunk · 1 past change · 1 ticket");
  await expect(history.getByRole("row")).toHaveText([
    `h1${FIX}PR 61SHOP-88 BugBots flooded sign-in while the rate limit was 600`,
  ]);
});

test("with the flag off, the PR reads no history and Run details has none", async ({
  page,
  server,
}) => {
  const id = await openReview(page);
  await requestAiReview(page);

  await expect(
    page.getByRole("article", { name: FINDING }).locator("[data-slot=point-history]"),
  ).toHaveCount(0);
  expect(await historyOf(server, id)).toBeNull();
  await page.getByRole("button", { name: "Run details…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("region", { name: "Line history" })).toHaveCount(0);
});
