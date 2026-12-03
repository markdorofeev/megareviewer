/** A format the comment field's toolbar has a button for. */
export type Format =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "link"
  | "quote"
  | "bullets"
  | "numbers"
  | "tasks"
  | "heading";

/** The toolbar's buttons in their groups, in order. */
export const FORMAT_GROUPS: readonly (readonly Format[])[] = [
  ["heading", "bold", "italic", "strike"],
  ["quote", "code", "link"],
  ["bullets", "numbers", "tasks"],
];

/** Every format the toolbar has a button for, in its order. */
export const FORMATS: readonly Format[] = FORMAT_GROUPS.flat();
