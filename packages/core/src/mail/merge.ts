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

/** A link that is one merge field, or a merge field anywhere else. */
const LINK_OR_FIELD =
  /href="\$\{([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\}"|\$\{([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\}/g;

/** An address as people store it: a website often has no `https://`. */
function linkTo(value: string): string {
  const text = value.trim();
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return `mailto:${text}`;
  return /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:[:/?#]\S*)?$/u.test(text) ? `https://${text}` : text;
}

/** Values are data: they are escaped, so a record can never add markup to the message. */
export function mergeHtml(html: string, values: MergeValues): string {
  // One pass: a value that itself reads like a merge field must stay text.
  return html.replace(
    LINK_OR_FIELD,
    (whole, linkModule: string | undefined, linkField: string, module: string, field: string) => {
      const value = linkModule ? values(linkModule, linkField) : values(module, field);
      if (value === undefined) return whole;
      if (linkModule) return `href="${escapeHtml(linkTo(value))}"`;
      return escapeHtml(value).replace(/\r\n?|\n/g, "<br>");
    },
  );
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
