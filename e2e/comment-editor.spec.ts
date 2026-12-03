import type { Page } from "@playwright/test";
import { expect, type FakeServer, PR, publishAttempts, TOKEN, test } from "./fake-server.ts";

// A draft written with the toolbar, a list typed with Enter and Suggest change, submitted: what the
// fake host receives is the body both hosts read.

const BITBUCKET_BUGFIX = "https://bitbucket.org/acme/payments/pull-requests/42";

const openReview = async (page: Page, url: string, title: string) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(url);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
};

/** Writes a bold word, a list and a suggestion of the box's lines, ending the last one with `tail`. */
const writeFormatted = async (page: Page, tail: string) => {
  const box = page.locator("[data-slot=line-comment]");
  const field = box.getByRole("textbox", { name: /^Comment on/ });
  const tool = (name: string) => box.getByRole("button", { name, exact: true });
  await tool("Bold").click();
  await field.pressSequentially("Guard");
  await field.press("End");
  await field.pressSequentially(" the null.");
  await field.press("Shift+Enter");
  await field.pressSequentially("one");
  await tool("Bulleted list").click();
  await field.press("End");
  await field.press("Enter");
  await field.pressSequentially("two");
  await field.press("Enter");
  await field.press("Enter");
  await tool("Suggest change").click();
  await field.pressSequentially(tail);
  await expect(field).toBeFocused();
  await box.getByRole("button", { name: "Add to review", exact: true }).click();
};

const submit = async (page: Page) => {
  await page
    .locator("[data-slot=review-bar]")
    .getByRole("button", { name: /^Submit review…/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Submit review" });
  await dialog.getByRole("button", { name: "Submit 1 comment" }).click();
  await expect(dialog).toBeHidden();
};

const posted = async (server: FakeServer) => {
  const attempts = await publishAttempts(server);
  return attempts.at(-1)?.publication.comments.map((comment) => comment.body);
};

test("posts a formatted draft with a suggestion on a range to GitHub", async ({ page, server }) => {
  await openReview(page, PR.smallFeature, "Add receipt download endpoint");
  const receipts = page.locator('[data-slot=file-card][data-path="src/services/receipts.ts"]');
  const number = (of: number) =>
    receipts.getByRole("button", { name: `Comment on line ${of}`, exact: true });
  await number(3).click();
  await number(4).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("textbox", { name: "Comment on lines 3–4" })).toBeFocused();
  await writeFormatted(page, " // one hour");
  await submit(page);
  expect(await posted(server)).toEqual([
    [
      "**Guard** the null.",
      "",
      "- one",
      "- two",
      "",
      "```suggestion",
      "const RECEIPT_TTL_MS = 60 * 60 * 1000;",
      "const cache = new Map<string, { text: string; expiresAt: number }>(); // one hour",
      "```",
    ].join("\n"),
  ]);
});

test("posts a formatted draft with a suggestion to Bitbucket, and none on a range", async ({
  page,
  server,
}) => {
  await openReview(page, BITBUCKET_BUGFIX, "Fix crash when refunding store-credit orders");
  const refunds = page.locator('[data-slot=file-card][data-path="src/refunds.ts"]');
  const number = (of: number) =>
    refunds.getByRole("button", { name: `Comment on line ${of}`, exact: true });
  const box = page.locator("[data-slot=line-comment]");

  // On a range Bitbucket would apply a suggestion to the last line alone, so it's off.
  await number(6).click();
  await number(7).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("textbox", { name: "Comment on lines 6–7" })).toBeFocused();
  await expect(box.getByText("the comment goes on the last line")).toBeVisible();
  await expect(box.getByRole("button", { name: "Suggest change" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await box.getByRole("button", { name: "Cancel" }).click();

  await number(7).click();
  await writeFormatted(page, " // store credit");
  await submit(page);
  expect(await posted(server)).toEqual([
    [
      "**Guard** the null.",
      "",
      "- one",
      "- two",
      "",
      "```suggestion",
      "  if (payment === null) { // store credit",
      "```",
    ].join("\n"),
  ]);
});
