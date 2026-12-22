/** Merge fields of email templates: `${Module.Field}`. Pure; also used by the browser editor. */
const MERGE_FIELD = /\$\{([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\}/g;

export const mergeToken = (module: string, field: string) => `\${${module}.${field}}`;

/** `undefined` leaves the field as written; an empty string removes it. */
export type MergeValues = (module: string, field: string) => string | undefined;

/** The merge fields a text uses, as `Module.Field`. */
export const usedMergeFields = (text: string): ReadonlySet<string> =>
  new Set([...text.matchAll(MERGE_FIELD)].map(([, module, field]) => `${module}.${field}`));

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);

/** Values are data: they are escaped, so a record can never add markup to the message. */
export function mergeHtml(html: string, values: MergeValues): string {
  return html.replace(MERGE_FIELD, (token, module: string, field: string) => {
    const value = values(module, field);
    return value === undefined ? token : escapeHtml(value).replace(/\r\n?|\n/g, "<br>");
  });
}

/** For a subject: one line of plain text. */
export function mergeLine(text: string, values: MergeValues): string {
  return text.replace(
    MERGE_FIELD,
    (token, module: string, field: string) =>
      // biome-ignore lint/suspicious/noControlCharactersInRegex: a header must stay on one line.
      values(module, field)?.replace(/[\u0000-\u001f\u007f]+/g, " ") ?? token,
  );
}
