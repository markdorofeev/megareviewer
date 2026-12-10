import type { Locator, Page } from "@playwright/test";
import { expect, type FakeServer, PR, publishAttempts, TOKEN, test } from "./fake-server.ts";

// A draft written in the field that shows it, with the toolbar, a key and typed Markdown, and
// Suggest change, submitted: what the fake host receives is the Markdown both hosts read.

const BITBUCKET_BUGFIX = "https://bitbucket.org/acme/payments/pull-requests/42";

const openReview = async (page: Page, url: string, title: string) => {
  await page.goto(`/?token=${TOKEN}`);
  await page.getByRole("textbox", { name: "Pull request link" }).fill(url);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Analysis progress" })).toBeHidden();
};

/**
 * Bold from the toolbar and off with the key, a list typed as Markdown and ended with Enter on an
 * empty item, and a suggestion of the box's lines, its last one ending with `tail`.
 */
const writeFormatted = async (page: Page, tail: string) => {
  const box = page.locator("[data-slot=line-comment]");
  const field = box.getByRole("textbox", { name: /^Comment on/ });
  const tool = (name: string) => box.getByRole("button", { name, exact: true });
  await tool("Bold").click();
  await expect(tool("Bold")).toHaveAttribute("aria-pressed", "true");
  await field.pressSequentially("Guard");
  await page.keyboard.press("ControlOrMeta+b");
  await field.pressSequentially(" the null.");
  await expect(field.locator("strong")).toHaveText("Guard");
  await field.press("Enter");
  await field.pressSequentially("- one");
  await field.press("Enter");
  await field.pressSequentially("two");
  await expect(tool("Bulleted list")).toHaveAttribute("aria-pressed", "true");
  await field.press("Enter");
  await field.press("Enter");
  await tool("Suggest change").click();
  await expect(tool("Suggest change")).toHaveAttribute("aria-disabled", "true");
  await field.pressSequentially(tail);
  await expect(field).toBeFocused();
  await expect(field.locator("[data-slot=suggestion-block] [data-kind=del]").first()).toBeVisible();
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

/** Pastes what a clipboard holds into the field, by type, as the browser hands it over. */
const paste = (field: Locator, data: Readonly<Record<string, string>>) =>
  field.evaluate((element, types) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(types)) clipboardData.setData(type, value);
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);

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

test("undoes and redoes, and pastes Markdown, a URL over text and a table", async ({
  page,
  server,
}) => {
  await openReview(page, BITBUCKET_BUGFIX, "Fix crash when refunding store-credit orders");
  const refunds = page.locator('[data-slot=file-card][data-path="src/refunds.ts"]');
  await refunds.getByRole("button", { name: "Comment on line 7", exact: true }).click();
  const box = page.locator("[data-slot=line-comment]");
  const field = box.getByRole("textbox", { name: "Comment on line 7" });
  await expect(field).toBeFocused();

  // ⌘Z and ⇧⌘Z are the field's own history.
  await field.pressSequentially("Oops");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveText("");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(field).toHaveText("Oops");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveText("");

  await paste(field, { "text/plain": "See _the docs_ for `refund()`" });
  await expect(field.locator("em")).toHaveText("the docs");
  await field.evaluate((element) => {
    const text = [...element.querySelectorAll("em")].at(0)?.firstChild;
    if (text == null) throw new Error("no text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await paste(field, { "text/plain": "https://example.com/refunds" });
  await expect(field.getByRole("link", { name: "the docs" })).toBeVisible();

  await field.evaluate((element) => {
    const line = element.querySelector("p");
    if (line === null) throw new Error("no line");
    window.getSelection()?.collapse(line, line.childNodes.length);
  });
  // The toolbar follows the field's selection: the caret has left the link.
  await expect(box.getByRole("button", { name: "Link", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await field.press("Enter");
  await paste(field, {
    "text/plain": "Case\tRefund\nStore credit\tNone",
    "text/html":
      "<table><tr><td>Case</td><td>Refund</td></tr><tr><td>Store credit</td><td>None</td></tr></table>",
  });
  await expect(field.locator("table")).toBeVisible();

  await box.getByRole("button", { name: "Add to review", exact: true }).click();
  await submit(page);
  expect(await posted(server)).toEqual([
    [
      "See [_the docs_](https://example.com/refunds) for `refund()`",
      "",
      "| Case | Refund |",
      "| --- | --- |",
      "| Store credit | None |",
    ].join("\n"),
  ]);
});

test("shows a text field's focus in the code in the foreground, and outside it in the primary", async ({
  page,
}) => {
  await openReview(page, PR.smallFeature, "Add receipt download endpoint");
  const outline = (field: Locator) =>
    field.evaluate((element) => {
      const style = getComputedStyle(element);
      const probe = document.createElement("span");
      document.body.append(probe);
      const of = (token: string) => {
        probe.style.color = `var(--${token})`;
        return getComputedStyle(probe).color;
      };
      const colors = { foreground: of("foreground"), ring: of("ring") };
      probe.remove();
      return {
        width: style.outlineWidth,
        color:
          style.outlineColor === colors.foreground
            ? "foreground"
            : style.outlineColor === colors.ring
              ? "ring"
              : style.outlineColor,
      };
    });
  const changes = page.getByRole("region", { name: "Changes" });
  const receipts = changes.locator('[data-slot=file-card][data-path="src/services/receipts.ts"]');
  await receipts.getByRole("button", { name: "Comment on line 3", exact: true }).click();
  const comment = page.getByRole("textbox", { name: "Comment on line 3" });
  await expect(comment).toBeFocused();
  await expect.poll(() => outline(comment)).toEqual({ width: "2px", color: "foreground" });
  await page.keyboard.press("Escape");

  const thread = changes.getByRole("article", { name: "Thread on line 4", exact: true });
  await thread.getByRole("button", { name: "Reply…" }).click();
  const reply = thread.getByRole("textbox", { name: "Reply to the thread on line 4" });
  await expect(reply).toBeFocused();
  await expect.poll(() => outline(reply)).toEqual({ width: "2px", color: "foreground" });

  const filter = page.getByRole("textbox", { name: "Filter files by name or path" });
  await filter.click();
  await expect.poll(() => outline(filter)).toEqual({ width: "2px", color: "ring" });
});

test("quotes a thread's comment in its reply, and posts the quote as Markdown", async ({
  page,
}) => {
  await openReview(page, PR.smallFeature, "Add receipt download endpoint");
  const changes = page.getByRole("region", { name: "Changes" });
  const cache = changes.getByRole("article", { name: "Thread on line 4", exact: true });
  const comment = cache.getByText(/^This cache never evicts\./);
  await comment.scrollIntoViewIfNeeded();
  await comment.selectText();
  await page.locator("[data-slot=selection-quote]").click();
  const reply = cache.getByRole("textbox", { name: "Reply to the thread on line 4" });
  await expect(reply).toBeFocused();
  await expect(reply.locator("blockquote")).toContainText("This cache never evicts.");
  await reply.pressSequentially("Capped now.");
  // Under the quote, not in it.
  await expect(reply.locator("blockquote")).not.toContainText("Capped now.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(reply).toBeHidden();
  const sent = cache.locator("[data-slot=thread-body]").last();
  await expect(sent.locator("blockquote")).toContainText("This cache never evicts.");
  await expect(sent.locator("blockquote")).not.toContainText("Capped now.");
  await expect(sent.getByText("Capped now.")).toBeVisible();
});

test("quotes a thread's comment in its reply on Bitbucket", async ({ page }) => {
  await openReview(page, BITBUCKET_BUGFIX, "Fix crash when refunding store-credit orders");
  const changes = page.getByRole("region", { name: "Changes" });
  const refunds = changes.locator('[data-slot=file-card][data-path="src/refunds.ts"]');
  await refunds.getByRole("button", { name: "Comment on line 7", exact: true }).click();
  await changes.getByRole("textbox", { name: "Comment on line 7" }).fill("Why is it null here?");
  await changes.getByRole("button", { name: "Comment now" }).click();
  const thread = changes.getByRole("article", { name: "Thread on line 7", exact: true });
  const comment = thread.getByText("Why is it null here?");
  await expect(comment).toBeVisible();
  await comment.selectText();
  await page.locator("[data-slot=selection-quote]").click();
  const reply = thread.getByRole("textbox", { name: "Reply to the thread on line 7" });
  await expect(reply).toBeFocused();
  await reply.pressSequentially("Store credit has no payment.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(reply).toBeHidden();
  const sent = thread.locator("[data-slot=thread-body]").last();
  await expect(sent.locator("blockquote")).toHaveText("Why is it null here?");
  await expect(sent.getByText("Store credit has no payment.")).toBeVisible();
});

test("keeps what's typed while the editor is still loading", async ({ page, server }) => {
  // The editor's chunk is held back until the reviewer has typed.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/comment-editor[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await openReview(page, PR.smallFeature, "Add receipt download endpoint");
  const receipts = page.locator('[data-slot=file-card][data-path="src/services/receipts.ts"]');
  await receipts.getByRole("button", { name: "Comment on line 3", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Comment on line 3" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Typed **early**");
  await expect(field).toHaveText("Typed **early**");
  release();
  const box = page.locator("[data-slot=line-comment]");
  await expect(box.getByRole("toolbar", { name: "Formatting" })).toBeVisible();
  await expect(field.locator("strong")).toHaveText("early");
  await expect(field).toBeFocused();
  await page.keyboard.type(" and after.");
  await box.getByRole("button", { name: "Add to review", exact: true }).click();
  await submit(page);
  expect(await posted(server)).toEqual(["Typed **early** and after."]);
});

for (const width of [1024, 1440]) {
  test(`scrolls a suggestion's long line under its header and gutter, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openReview(page, PR.smallFeature, "Add receipt download endpoint");
    const receipts = page.locator('[data-slot=file-card][data-path="src/services/receipts.ts"]');
    await receipts.getByRole("button", { name: "Comment on line 4", exact: true }).click();
    const box = page.locator("[data-slot=line-comment]");
    await box.getByRole("button", { name: "Suggest change", exact: true }).click();
    await page.keyboard.type(` // ${"kept until the process restarts, ".repeat(6)}`);
    const block = box.locator("[data-slot=suggestion-block]");
    const lines = block.locator("[data-slot=suggestion-lines]");
    // The code has scrolled to the caret, at the end of the long line.
    await expect
      .poll(() => lines.evaluate((code) => code.closest("[data-slot=suggestion-code]")?.scrollLeft))
      .toBeGreaterThan(0);
    const edges = await block.boundingBox();
    if (edges === null) throw new Error("no block");
    const inside = async (part: string) => {
      const shown = await block.locator(part).first().boundingBox();
      if (shown === null) throw new Error(`no ${part}`);
      return shown.x >= edges.x && shown.x + shown.width <= edges.x + edges.width + 0.5;
    };
    // The header and the − and + stay where they are while the code scrolls.
    expect(await inside("[data-slot=suggestion-title]")).toBe(true);
    expect(await inside("[data-kind=del] [data-slot=suggestion-gutter]")).toBe(true);
    expect(await inside("[data-kind=add] [data-slot=suggestion-gutter]")).toBe(true);
    await expect(block.locator("[data-slot=suggestion-title]")).toHaveText("Suggested change");
    // Back at the line's start, the code scrolls back, clear of the − and +.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowLeft" : "Home");
    await expect
      .poll(() => lines.evaluate((code) => code.closest("[data-slot=suggestion-code]")?.scrollLeft))
      .toBe(0);
  });
}

test("loads the editor only when a comment field opens", async ({ page }) => {
  const loaded: string[] = [];
  page.on("request", (request) => {
    if (/comment-editor[^/]*\.js$/.test(request.url())) loaded.push(request.url());
  });
  await openReview(page, PR.smallFeature, "Add receipt download endpoint");
  expect(loaded).toEqual([]);
  const receipts = page.locator('[data-slot=file-card][data-path="src/services/receipts.ts"]');
  await receipts.getByRole("button", { name: "Comment on line 3", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Comment on line 3" })).toBeFocused();
  expect(loaded).toHaveLength(1);
});
