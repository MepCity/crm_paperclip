import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { derivePurposeKey, getAppSecret } from "../webforms/tokens";
import { escapeHtml, severalRecipients, UNSUBSCRIBE, withoutUnsubscribe } from "./merge";

/** Whom an unsubscribe link belongs to. */
export interface UnsubscribeTarget {
  orgId: string;
  /** Null: the ready link. */
  linkId: string | null;
  address: string;
}

const VERSION = 1;
const NONCE = 12;
const TAG = 16;
const ID = 16;
const MAX_TOKEN = 1200;
const NO_LINK = "00000000-0000-0000-0000-000000000000";

const keyOf = () => Buffer.from(derivePurposeKey("unsubscribe", getAppSecret()), "base64url");
const bytesOf = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
const idOf = (bytes: Buffer) =>
  bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/**
 * The token of an unsubscribe link: sealed with a key of the application, so it can be neither
 * guessed nor read, and nothing has to be stored for it. It does not expire: a person may use the
 * link of an old message.
 */
export function createUnsubscribeToken({ orgId, linkId, address }: UnsubscribeTarget): string {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", keyOf(), nonce);
  const sealed = Buffer.concat([
    cipher.update(
      Buffer.concat([
        Buffer.from([VERSION]),
        bytesOf(orgId),
        bytesOf(linkId ?? NO_LINK),
        Buffer.from(address.trim().toLowerCase(), "utf8"),
      ]),
    ),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString("base64url");
}

/** Null for everything that is not a token of this application, whatever is wrong with it. */
export function readUnsubscribeToken(token: unknown): UnsubscribeTarget | null {
  if (typeof token !== "string" || token.length > MAX_TOKEN || !/^[A-Za-z0-9_-]+$/.test(token))
    return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length <= NONCE + TAG + 1 + 2 * ID) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyOf(), bytes.subarray(0, NONCE), {
      authTagLength: TAG,
    });
    decipher.setAuthTag(bytes.subarray(-TAG));
    const text = Buffer.concat([decipher.update(bytes.subarray(NONCE, -TAG)), decipher.final()]);
    if (text[0] !== VERSION) return null;
    const linkId = idOf(text.subarray(1 + ID, 1 + 2 * ID));
    return {
      orgId: idOf(text.subarray(1, 1 + ID)),
      linkId: linkId === NO_LINK ? null : linkId,
      address: text.subarray(1 + 2 * ID).toString("utf8"),
    };
  } catch {
    return null;
  }
}

export const appAddress = (): string =>
  (process.env.APP_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
export const unsubscribeUrl = (target: UnsubscribeTarget): string =>
  `${appAddress()}/unsubscribe/${createUnsubscribeToken(target)}`;

const FIELD = new RegExp(`\\$\\{${UNSUBSCRIBE}\\.([A-Za-z0-9_]+)\\}`, "g");
const LINK = new RegExp(
  `<a\\b[^>]*href="\\$\\{${UNSUBSCRIBE}\\.([A-Za-z0-9_]+)\\}"[^>]*>([\\s\\S]*?)</a>`,
);
const linkIdOf = (field: string): string | null => {
  const hex = /^L([0-9a-f]{32})$/.exec(field)?.[1];
  return hex ? idOf(Buffer.from(hex, "hex")) : null;
};

export interface SentContent {
  text?: string;
  html?: string;
}

const wordsOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

function withoutLinks<Content extends SentContent>(content: Content): Content {
  const { html, text } = content;
  const left = { ...content };
  if (html !== undefined) left.html = withoutUnsubscribe(html);
  if (text !== undefined) {
    let words = withoutUnsubscribe(text);
    // The text version still has the words of the link, mostly at its end.
    const label = wordsOf(LINK.exec(html ?? "")?.[2] ?? "");
    const at = label ? words.lastIndexOf(label) : -1;
    if (at >= 0) words = words.slice(0, at) + words.slice(at + label.length);
    left.text = words.trimEnd();
  }
  return left;
}

/**
 * Puts the address of the recipient into the unsubscribe links of a message that is about to be
 * sent. `url` is for the header that lets a mail program offer the same. A message to several
 * people loses its links here and gets no header: whoever used them would opt somebody else out.
 */
export function withUnsubscribeLinks<Content extends SentContent>(
  orgId: string,
  recipients: readonly { address: string }[],
  content: Content,
): { content: Content; url?: string } {
  const [first] = recipients;
  const { html, text } = content;
  const used = [...`${html ?? ""}\n${text ?? ""}`.matchAll(FIELD)].map(([, field]) => field ?? "");
  if (!first || !used.length) return { content };
  if (severalRecipients(recipients)) return { content: withoutLinks(content) };
  const urls = new Map<string, string>();
  const urlOf = (field: string) => {
    const linkId = linkIdOf(field);
    const known = urls.get(linkId ?? "");
    if (known) return known;
    const url = unsubscribeUrl({ orgId, linkId, address: first.address });
    urls.set(linkId ?? "", url);
    return url;
  };
  const filled = { ...content };
  if (html !== undefined)
    filled.html = html.replace(FIELD, (_, field: string) => escapeHtml(urlOf(field)));
  if (text !== undefined) {
    const written = text.replace(FIELD, (_, field: string) => urlOf(field));
    // The text version of a message has no links, so the address stands at its end.
    const [, field = "", label = ""] = LINK.exec(html ?? "") ?? [];
    filled.text =
      field && written === text ? `${text}\n\n${wordsOf(label)}\n${urlOf(field)}` : written;
  }
  return { content: filled, url: urlOf(used[0] ?? "") };
}
