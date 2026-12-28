import { MAX_FIELD_API_NAME } from "../records/address-fields";

/** Merge fields of email templates: `${Module.Field}`. Pure; also used by the browser editor. */
const MERGE_FIELD = /\$\{([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\}/g;

/** A presentation suffix that readers of the email grammar leave as literal text. */
export const DATE_ONLY_SUFFIX = ":date";
const apiName = `[A-Za-z]\\w{0,${MAX_FIELD_API_NAME - 1}}`;
export const DOCUMENT_FIELD_PATH = new RegExp(
  `^${apiName}(?:__${apiName})?\\.${apiName}(?::date)?$`,
);
export const DOCUMENT_MERGE_FIELD = /\$\{([A-Za-z]\w*)\.([A-Za-z]\w*(?::date)?)\}/g;

export const mergeToken = (module: string, field: string) => `\${${module}.${field}}`;

/**
 * The source of unsubscribe links: `${Unsubscribe.Default}`, or `${Unsubscribe.L<id>}` for a link
 * of the organization. It stays in the message as written until the moment it is sent, because
 * the address behind it belongs to one recipient.
 */
export const UNSUBSCRIBE = "Unsubscribe";
export const unsubscribeToken = (linkId: string | null) =>
  mergeToken(UNSUBSCRIBE, linkId ? `L${linkId.replaceAll("-", "").toLowerCase()}` : "Default");
export const hasUnsubscribeLink = (html: string) =>
  /href="\$\{Unsubscribe\.[A-Za-z0-9_]+\}"/.test(html);

const UNSUBSCRIBE_LINK = /<a\b[^>]*href="\$\{Unsubscribe\.[A-Za-z0-9_]+\}"[^>]*>([\s\S]*?)<\/a>/g;
const UNSUBSCRIBE_FIELD = /\$\{Unsubscribe\.[A-Za-z0-9_]+\}/g;
/** Whether a text or its design names an unsubscribe link in any way. */
export const usesUnsubscribe = (text: string) => text.search(UNSUBSCRIBE_FIELD) >= 0;
/** The message without its unsubscribe links and the words they stood on. */
export const withoutUnsubscribe = (text: string) =>
  text.replace(UNSUBSCRIBE_LINK, "").replace(UNSUBSCRIBE_FIELD, "");

/** An unsubscribe link belongs to one person: a message several people get can carry none. */
export const severalRecipients = (recipients: readonly { address: string }[]) =>
  new Set(recipients.map(({ address }) => address.trim().toLowerCase())).size > 1;

/** `undefined` leaves the field as written; an empty string removes it. */
export type MergeValues = (module: string, field: string) => string | undefined;

/** The merge fields a text uses, as `Module.Field`. */
export const usedMergeFields = (text: string, syntax?: "document"): ReadonlySet<string> =>
  new Set(
    [...text.matchAll(syntax === "document" ? DOCUMENT_MERGE_FIELD : MERGE_FIELD)].map(
      ([, module, field]) => `${module}.${field}`,
    ),
  );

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
const DOCUMENT_LINK_OR_FIELD = new RegExp(
  `href="${DOCUMENT_MERGE_FIELD.source}"|${DOCUMENT_MERGE_FIELD.source}`,
  "g",
);

/** An address as people store it: a website often has no `https://`. */
function linkTo(value: string): string {
  const text = value.trim();
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return `mailto:${text}`;
  return /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:[:/?#]\S*)?$/u.test(text) ? `https://${text}` : text;
}

/** Values are data: they are escaped, so a record can never add markup to the message. */
export function mergeHtml(html: string, values: MergeValues, syntax?: "document"): string {
  // One pass: a value that itself reads like a merge field must stay text.
  return html.replace(
    syntax === "document" ? DOCUMENT_LINK_OR_FIELD : LINK_OR_FIELD,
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
