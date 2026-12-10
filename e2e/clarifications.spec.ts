import type { Page } from "@playwright/test";
import { expect, PR, TOKEN, test } from "./fake-server.ts";

/** Opens small-feature from the picker, asks Claude, and waits until its review has landed. */
const openWithClaude = async (page: Page) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(PR.smallFeature);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add receipt download endpoint" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
  await page.getByRole("button", { name: "Request AI review" }).click();
  await expect(page.locator("[data-slot=model-hairline]")).toHaveCount(0);
  await expect(page.locator("[data-landing]")).toHaveAttribute("data-landing", "done");
};

test("asks Claude about a finding, watches the answer come, reloads mid-answer and sees it end", async ({
  page,
  server,
}) => {
  await openWithClaude(page);
  const title = "Check src/routes/orders.ts";
  const card = page.getByRole("article", { name: title });
  const question = "Isn't this already checked by the caller?";
  const answer = `Answer to: ${question}`;
  const soFar = answer.slice(0, Math.ceil(answer.length / 3));

  // The answer stops a third of the way, until it's released.
  await server.request.post("/__fake/hold-answers");
  await card.getByRole("button", { name: `Ask Claude: ${title}` }).click();
  const field = card.getByRole("textbox", { name: `Ask Claude about ${title}` });
  await field.click();
  // Under a line of code a field's focus is the foreground, not the primary.
  expect(
    await field.evaluate((element) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--foreground)";
      document.body.append(probe);
      const foreground = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(element).outlineColor === foreground;
    }),
  ).toBe(true);
  await field.fill(question);
  await card.getByRole("button", { name: "Send" }).click();
  await expect(card.getByText(question, { exact: true })).toBeVisible();
  await expect(card.getByText(soFar, { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Send" })).toBeDisabled();

  // A page opened again finds the answer as far as it's written, and follows it.
  await page.reload();
  await expect(card.getByText(soFar, { exact: true })).toBeVisible();
  await server.request.post("/__fake/release-answers");
  await expect(card.getByText(answer, { exact: true })).toBeVisible();
  await expect(card.locator("[aria-busy=true]")).toHaveCount(0);

  // A follow-up goes after it, in the same card.
  await card.getByRole("textbox").fill("And the smallest fix?");
  await card.getByRole("textbox").press("Enter");
  await expect(card.getByText("Answer to: And the smallest fix?", { exact: true })).toBeVisible();

  // Ask Claude hides the conversation and shows it again; a reload starts it closed.
  const ask = card.getByRole("button", { name: `Ask Claude: ${title}, 2 asked` });
  await expect(ask).toHaveAttribute("aria-expanded", "true");
  await ask.click();
  await expect(card.getByText(answer, { exact: true })).toBeHidden();
  await ask.click();
  await expect(card.getByText(answer, { exact: true })).toBeVisible();
  await page.reload();
  await expect(ask).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByText(answer, { exact: true })).toBeHidden();

  await page.getByRole("button", { name: "Run details…" }).click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("row", { name: new RegExp(question.slice(0, 20)) })).toBeVisible();
});
