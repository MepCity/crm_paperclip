import { sanitizeEmailHtml } from "../mail/email-html";
import { decodeEntities } from "../records/note-html";

/**
 * The HTML of inventory templates: what an e-mail may hold (`sanitizeEmailHtml`: no scripts, no
 * forms, no outside address) without images and fonts. Images are blocks of their own, and every
 * document is written in the one font that is embedded in the PDF.
 */
export const cleanTemplateHtml = (html: string): string =>
  sanitizeEmailHtml(html)
    .replace(/<img\b(?:"[^"]*"|[^">])*>/gi, "")
    .replace(/ style="([^"]*)"/g, (_, style: string) => {
      const kept = style.split("; ").filter((part) => !/^font-family:/i.test(part));
      return kept.length ? ` style="${kept.join("; ")}"` : "";
    });

const ROW = /<tr\b[^>]*>(?:(?!<\/?tr\b)[\s\S])*<\/tr>/gi;

/** The innermost table rows of cleaned HTML. */
export const tableRows = (html: string): string[] => html.match(ROW) ?? [];

/** Writes every innermost table row again as `change` says. */
export const changeRows = (html: string, change: (row: string) => string): string =>
  html.replace(ROW, change);

export interface HtmlElement {
  tag: string;
  attrs: Readonly<Record<string, string>>;
  style: Readonly<Record<string, string>>;
  children: HtmlNode[];
}
export type HtmlNode = string | HtmlElement;

const EMPTY = new Set(["br", "hr", "col"]);
const TOKEN = /<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|[^">])*)>|[^<]+|</gi;
/** Deeper nesting than anybody writes; what lies below becomes part of the last level. */
const DEPTH_MAX = 60;

function attributes(raw: string): Record<string, string> {
  return Object.fromEntries(
    [...raw.matchAll(/([a-z-]+)="([^"]*)"/gi)].map(([, name = "", value = ""]) => [
      name.toLowerCase(),
      decodeEntities(value),
    ]),
  );
}

export function styleOf(text: string | undefined): Record<string, string> {
  return Object.fromEntries(
    (text ?? "").split(";").flatMap((part) => {
      const at = part.indexOf(":");
      return at < 0 ? [] : [[part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()]];
    }),
  );
}

/** Reads cleaned HTML, whose tags are written in one way, as a tree. */
export function readHtml(html: string): HtmlNode[] {
  const root: HtmlElement = { tag: "", attrs: {}, style: {}, children: [] };
  const open: HtmlElement[] = [root];
  const top = () => open[open.length - 1] ?? root;
  for (const [text, closing, name, raw] of html.matchAll(TOKEN)) {
    if (!name) {
      top().children.push(decodeEntities(text));
      continue;
    }
    const tag = name.toLowerCase();
    if (closing) {
      const at = open.findLastIndex((element) => element.tag === tag);
      if (at > 0) open.length = at;
      continue;
    }
    const attrs = attributes(raw ?? "");
    const element = { tag, attrs, style: styleOf(attrs.style), children: [] };
    top().children.push(element);
    if (!EMPTY.has(tag) && open.length < DEPTH_MAX) open.push(element);
  }
  return root.children;
}
