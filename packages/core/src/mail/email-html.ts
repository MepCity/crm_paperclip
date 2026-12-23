import {
  ALLOWED_TAGS,
  escapeAttr,
  type HtmlPolicy,
  isSafeColor,
  rebuildHtml,
  safeHref,
} from "../records/note-html";

/**
 * Pure (DOM-free) allowlist policy for the messages we write: templates, drafts and what is sent.
 * It keeps everything the note policy keeps, unchanged, and adds what a designed email needs:
 * tables, images, headings, alignment and spacing.
 *
 * Images are only the files uploaded here (`cid:<file id>`), never an address on the web: a merge
 * field in such an address would hand a record's value to another server as soon as anybody
 * looks at the message.
 */

/** The parts of a block layout, kept in `data-block`. */
export const EMAIL_BLOCKS = [
  "page",
  "text",
  "image",
  "button",
  "divider",
  "spacer",
  "columns",
  "column",
] as const;
const BLOCKS: ReadonlySet<string> = new Set(EMAIL_BLOCKS);

const TABLE_TAGS = ["table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr"];
const CELLS = ["td", "th"];
const TAGS: ReadonlySet<string> = new Set([
  ...ALLOWED_TAGS,
  ...TABLE_TAGS,
  ...CELLS,
  ...["h1", "h2", "h3", "h4", "h5", "h6", "hr", "img", "center", "pre", "code", "small"],
]);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const IMAGE_ID = new RegExp(`^${UUID}$`, "i");
const CID = new RegExp(`^cid:(${UUID})$`, "i");
const STORED_IMAGE = new RegExp(`src="cid:(${UUID})"`, "gi");
/** A link that is one merge field; its value is checked when it is filled. */
const LINK_FIELD = /^\$\{[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*\}$/;

const LENGTH = "(?:0|auto|normal|\\d{1,4}(?:\\.\\d{1,3})?(?:px|pt|em|rem|%)?)";
const exactly = (source: string) => new RegExp(`^(?:${source})$`, "i");
const length = exactly(LENGTH);
const box = exactly(`${LENGTH}(?:\\s+${LENGTH}){0,3}`);
const align = exactly("left|center|right|justify|start|end");
const BORDER_PART = exactly(`${LENGTH}|none|solid|dashed|dotted|double|thin|medium|thick`);
const isColor = (value: string) => isSafeColor(value) || /^[a-z]{3,20}$/i.test(value);
const isBorder = (value: string) =>
  (value.match(/rgba?\([^)]*\)|\S+/gi) ?? []).every(
    (part) => BORDER_PART.test(part) || isColor(part),
  );

const STYLES: Readonly<Record<string, RegExp | ((value: string) => boolean)>> = {
  color: isColor,
  "background-color": isColor,
  "text-align": align,
  "vertical-align": exactly("top|middle|bottom|baseline"),
  "font-family": /^[\p{L}\d\s,'"-]{1,200}$/u,
  "font-size": exactly(
    `${LENGTH}|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger`,
  ),
  "font-weight": exactly("normal|bold|bolder|lighter|[1-9]00"),
  "font-style": exactly("normal|italic|oblique"),
  "text-decoration": exactly("none|underline|line-through"),
  "text-decoration-line": exactly("none|underline|line-through|underline line-through"),
  "line-height": length,
  "letter-spacing": length,
  "text-indent": length,
  width: length,
  "max-width": length,
  "min-width": length,
  height: length,
  "max-height": length,
  "min-height": length,
  display: exactly("block|inline|inline-block|table|table-row|table-cell"),
  "table-layout": exactly("auto|fixed"),
  "border-collapse": exactly("collapse|separate"),
  "border-spacing": box,
  "border-radius": box,
  "border-color": isBorder,
  "border-width": isBorder,
  "border-style": isBorder,
  ...Object.fromEntries(
    ["", "-top", "-right", "-bottom", "-left"].flatMap((side) => [
      [`border${side}`, isBorder],
      [`padding${side}`, box],
      [`margin${side}`, box],
    ]),
  ),
};
const LIST_STYLE = exactly("disc|circle|square|decimal|lower-alpha|lower-roman");

function cleanStyle(style: string, tag: string): string {
  const out = new Map<string, string>();
  for (const declaration of style.split(";")) {
    const at = declaration.indexOf(":");
    if (at < 0) continue;
    let name = declaration.slice(0, at).trim().toLowerCase();
    const value = declaration
      .slice(at + 1)
      .replace(/!\s*important\s*$/i, "")
      .trim();
    if (!value) continue;
    if (name === "background") name = "background-color";
    if (name === "list-style-type") {
      if ((tag === "ul" || tag === "ol") && LIST_STYLE.test(value)) out.set(name, value);
      continue;
    }
    const rule = Object.hasOwn(STYLES, name) ? STYLES[name] : undefined;
    if (rule && (typeof rule === "function" ? rule(value) : rule.test(value))) out.set(name, value);
  }
  return [...out].map(([name, value]) => `${name}: ${value}`).join("; ");
}

const SIZE = /^\d{1,4}%?$/;
const COUNT = /^\d{1,3}$/;
const ATTRIBUTES: readonly {
  name: string;
  tags?: readonly string[];
  valid: (value: string) => boolean;
}[] = [
  { name: "data-block", tags: ["div"], valid: (value) => BLOCKS.has(value) },
  { name: "align", valid: (value) => align.test(value) },
  { name: "valign", valid: (value) => /^(?:top|middle|bottom|baseline)$/i.test(value) },
  { name: "dir", valid: (value) => /^(?:ltr|rtl)$/i.test(value) },
  {
    name: "width",
    tags: ["table", "col", "td", "th", "img", "hr"],
    valid: (value) => SIZE.test(value),
  },
  { name: "height", tags: ["table", "tr", "td", "th", "img"], valid: (value) => SIZE.test(value) },
  { name: "border", tags: ["table", "img"], valid: (value) => COUNT.test(value) },
  { name: "cellpadding", tags: ["table"], valid: (value) => COUNT.test(value) },
  { name: "cellspacing", tags: ["table"], valid: (value) => COUNT.test(value) },
  { name: "role", tags: ["table"], valid: (value) => value === "presentation" },
  { name: "colspan", tags: CELLS, valid: (value) => COUNT.test(value) },
  { name: "rowspan", tags: CELLS, valid: (value) => COUNT.test(value) },
  { name: "bgcolor", tags: ["table", "tr", ...CELLS], valid: isColor },
];

function commonAttributes(tag: string, attrs: ReadonlyMap<string, string>): string {
  let out = "";
  for (const { name, tags, valid } of ATTRIBUTES) {
    const value = attrs.get(name)?.trim();
    if (value && (!tags || tags.includes(tag)) && valid(value)) {
      out += ` ${name}="${escapeAttr(value)}"`;
    }
  }
  const style = cleanStyle(attrs.get("style") ?? "", tag);
  return style ? `${out} style="${escapeAttr(style)}"` : out;
}

const EMAIL_POLICY: HtmlPolicy = {
  tags: TAGS,
  empty: new Set(["br", "hr", "img", "col"]),
  rename: { font: "span" },
  open(tag, attrs) {
    if (tag === "br") return "<br>";
    if (tag === "a") {
      const raw = attrs.get("href")?.trim() ?? "";
      const href = LINK_FIELD.test(raw) ? raw : safeHref(raw);
      const link = href
        ? ` href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer"`
        : "";
      return `<a${link}${commonAttributes(tag, attrs)}>`;
    }
    if (tag === "img") {
      // On screen the image shows a local copy; the editor names its file in `data-image`.
      const shown = attrs.get("data-image")?.trim() ?? "";
      const id = IMAGE_ID.test(shown) ? shown : CID.exec(attrs.get("src")?.trim() ?? "")?.[1];
      if (!id) return null;
      const alt = attrs.get("alt") ?? "";
      return `<img src="cid:${id.toLowerCase()}" alt="${escapeAttr(alt)}"${commonAttributes(tag, attrs)}>`;
    }
    if (tag === "font") {
      const style = [
        `color: ${attrs.get("color") ?? ""}`,
        `font-family: ${attrs.get("face") ?? ""}`,
        attrs.get("style") ?? "",
      ].join(";");
      return `<span${commonAttributes("span", new Map([["style", style]]))}>`;
    }
    return `<${tag}${commonAttributes(tag, attrs)}>`;
  },
};

/** Rebuilds the HTML of a message we write from the allowlist above. */
export const sanitizeEmailHtml = (html: string): string => rebuildHtml(html, EMAIL_POLICY);

/** The uploaded images a cleaned message shows, by file id. */
export const emailImageIds = (html: string): string[] => [
  ...new Set([...html.matchAll(STORED_IMAGE)].map((match) => (match[1] ?? "").toLowerCase())),
];

/** The same message without the images `keep` refuses. */
export const keepEmailImages = (html: string, keep: (id: string) => boolean): string =>
  html.replace(/<img src="cid:([0-9a-f-]{36})"(?:"[^"]*"|[^">])*>/gi, (tag, id: string) =>
    keep(id.toLowerCase()) ? tag : "",
  );

/** Something a reader sees: words or an image. */
export const hasEmailContent = (html: string): boolean =>
  /<img\b/i.test(html) ||
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|\u00a0/g, " ")
    .trim() !== "";
