/** Elements whose text a clipboard's HTML carries but a reader never sees. */
const UNSEEN = "style, script, template, title, meta";

/**
 * The rows of a table pasted as HTML, as a spreadsheet or a page puts it on the clipboard, each a
 * list of its cells' text. Null unless the HTML is one table and nothing else: a table among other
 * text, as a page that lays out code in one gives, pastes as text.
 */
export const tableOf = (html: string): string[][] | null => {
  if (!/<table[\s>]/i.test(html)) return null;
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll(UNSEEN)) element.remove();
  // A line break in a cell is a space in Markdown's, not two words run together.
  for (const element of page.querySelectorAll("br")) element.replaceWith(" ");
  const tables = page.querySelectorAll("table");
  const [table] = tables;
  if (table === undefined || tables.length !== 1) return null;
  const around = page.body.cloneNode(true);
  if (!(around instanceof HTMLElement)) return null;
  around.querySelector("table")?.remove();
  if ((around.textContent ?? "").trim() !== "") return null;
  const rows = [...table.rows].map((row) =>
    [...row.cells].map((cell) => (cell.textContent ?? "").trim()),
  );
  return rows.some((row) => row.length > 0) ? rows.filter((row) => row.length > 0) : null;
};
