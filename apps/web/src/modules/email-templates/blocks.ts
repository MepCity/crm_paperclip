import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { escapeHtml } from "@crm/core/mail/merge";
import { escapeAttr } from "@crm/core/records/note-html";
import { normalizeNoteLinkHref } from "@/components/records/notes/note-link-popover";

/**
 * A block layout is ordinary email HTML whose parts carry `data-block`; there is no second copy of
 * it. So a template, a draft and a message hold the same thing, and the editor reads the blocks
 * back from the HTML. What it does not recognise stays as it is inside a text block.
 */

export type Align = "left" | "center" | "right";

interface Frame {
  id: string;
  align: Align;
  /** CSS padding of the block. */
  padding: string;
  background: string;
}
export interface TextBlock extends Frame {
  type: "text";
  html: string;
}
export interface ImageBlock extends Frame {
  type: "image";
  /** Null until an image is chosen. */
  imageId: string | null;
  alt: string;
  href: string;
  width: number;
}
export interface ButtonBlock extends Frame {
  type: "button";
  label: string;
  href: string;
  color: string;
  textColor: string;
}
export interface DividerBlock extends Frame {
  type: "divider";
  color: string;
}
export interface SpacerBlock extends Frame {
  type: "spacer";
  height: number;
}
export type LeafBlock = TextBlock | ImageBlock | ButtonBlock | DividerBlock | SpacerBlock;
export interface ColumnsBlock extends Frame {
  type: "columns";
  columns: LeafBlock[][];
}
export type Block = LeafBlock | ColumnsBlock;
export type BlockType = Block["type"];

export const PAGE_WIDTH = 600;
const COLUMNS_PADDING = 12;
const LINK_FIELD = /^\$\{\w+\.\w+\}$/;

export const newId = () => crypto.randomUUID();
const frame = (padding = "12px 24px", align: Align = "left"): Frame => ({
  id: newId(),
  align,
  padding,
  background: "",
});

export function newBlock(type: BlockType, texts: { text: string; button: string }): Block {
  switch (type) {
    case "text":
      return { ...frame(), type, html: `<p>${escapeHtml(texts.text)}</p>` };
    case "image":
      return {
        ...frame("12px 24px", "center"),
        type,
        imageId: null,
        alt: "",
        href: "",
        width: 552,
      };
    case "button":
      return {
        ...frame("12px 24px", "center"),
        type,
        label: texts.button,
        href: "",
        color: "#1e6bd6",
        textColor: "#ffffff",
      };
    case "divider":
      return { ...frame(), type, color: "#cccccc" };
    case "spacer":
      return { ...frame("0"), type, height: 24 };
    case "columns":
      return {
        ...frame(`12px ${COLUMNS_PADDING}px`),
        type,
        columns: [0, 1].map(() => [newBlock("text", texts) as TextBlock]),
      };
  }
}

/** The link as it is stored, "" for none, or null when it is not a web or mail address. */
export function blockLink(href: string): string | null {
  const text = href.trim();
  if (!text || LINK_FIELD.test(text)) return text;
  return normalizeNoteLinkHref(text);
}

const linkAttribute = (href: string) => {
  const link = blockLink(href);
  return link ? ` href="${escapeAttr(link)}"` : "";
};

function content(block: Block): string {
  switch (block.type) {
    case "text":
      return block.html;
    case "image": {
      if (!block.imageId) return "";
      const image = `<img src="cid:${block.imageId}" alt="${escapeAttr(block.alt)}" width="${block.width}" style="display: inline-block; max-width: 100%; height: auto">`;
      const link = linkAttribute(block.href);
      return link ? `<a${link}>${image}</a>` : image;
    }
    case "button":
      return `<a${linkAttribute(block.href)} style="display: inline-block; padding: 12px 24px; background-color: ${block.color}; color: ${block.textColor}; border-radius: 4px; font-weight: bold; text-decoration: none">${escapeHtml(block.label)}</a>`;
    case "divider":
      return `<hr style="border: 0; border-top: 1px solid ${block.color}; margin: 0">`;
    case "spacer":
      return "";
    case "columns": {
      const width = Math.floor((PAGE_WIDTH - 2 * COLUMNS_PADDING) / block.columns.length);
      // No media queries in email: columns that do not fit beside each other wrap on their own.
      return block.columns
        .map(
          (column) =>
            `<div data-block="column" style="display: inline-block; width: 100%; max-width: ${width}px; vertical-align: top">${column.map(raw).join("")}</div>`,
        )
        .join("");
    }
  }
}

function raw(block: Block): string {
  const style = [
    `padding: ${block.padding}`,
    `text-align: ${block.align}`,
    ...(block.background ? [`background-color: ${block.background}`] : []),
    ...(block.type === "spacer" ? [`height: ${block.height}px`] : []),
  ].join("; ");
  return `<div data-block="${block.type}" style="${style}">${content(block)}</div>`;
}

export const blockHtml = (block: Block): string => sanitizeEmailHtml(raw(block));

export const blocksHtml = (blocks: readonly Block[]): string =>
  sanitizeEmailHtml(
    `<div data-block="page" style="max-width: ${PAGE_WIDTH}px; margin: 0 auto">${blocks.map(raw).join("")}</div>`,
  );

export const isBlockLayout = (html: string): boolean => /^\s*<div data-block="page"/.test(html);

// ----- reading ---------------------------------------------------------------

/** Declarations as written: the browser's own style object would rewrite the colours. */
function styles(element: Element | null): Record<string, string> {
  return Object.fromEntries(
    (element?.getAttribute("style") ?? "").split(";").flatMap((declaration) => {
      const at = declaration.indexOf(":");
      return at < 0 ? [] : [[declaration.slice(0, at).trim(), declaration.slice(at + 1).trim()]];
    }),
  );
}

function read(element: Element): Block | null {
  const style = styles(element);
  const base: Frame = {
    id: newId(),
    align:
      (["left", "center", "right"] as const).find((side) => side === style["text-align"]) ?? "left",
    padding: style.padding ?? "0",
    background: style["background-color"] ?? "",
  };
  const link = element.querySelector(":scope > a");
  switch (element.getAttribute("data-block")) {
    case "text":
      return { ...base, type: "text", html: element.innerHTML };
    case "image": {
      const image = element.querySelector("img");
      return {
        ...base,
        type: "image",
        imageId: image?.getAttribute("src")?.replace(/^cid:/, "") ?? null,
        alt: image?.getAttribute("alt") ?? "",
        href: link?.getAttribute("href") ?? "",
        width: Number(image?.getAttribute("width")) || 552,
      };
    }
    case "button": {
      const look = styles(link);
      return {
        ...base,
        type: "button",
        label: link?.textContent ?? "",
        href: link?.getAttribute("href") ?? "",
        color: look["background-color"] ?? "",
        textColor: look.color ?? "",
      };
    }
    case "divider":
      return {
        ...base,
        type: "divider",
        color: styles(element.querySelector("hr"))["border-top"]?.replace("1px solid ", "") ?? "",
      };
    case "spacer":
      return { ...base, type: "spacer", height: Number.parseInt(style.height ?? "", 10) || 0 };
    case "columns":
      return {
        ...base,
        type: "columns",
        columns: [...element.children].map(
          (column) => readAll(column).filter((block) => block.type !== "columns") as LeafBlock[],
        ),
      };
    default:
      return null;
  }
}

/** Line breaks between tags only lay out the code. */
const compact = (html: string) => html.replace(/>\s+</g, "><");

const inDom = (html: string) => new DOMParser().parseFromString(html, "text/html").body;

function readAll(parent: Element, whole = false): Block[] {
  return [...parent.childNodes].flatMap((node): Block[] => {
    if (!(node instanceof Element)) {
      const text = node.textContent ?? "";
      return text.trim() ? [{ ...frame("0"), type: "text", html: escapeHtml(text) }] : [];
    }
    if (whole && node.getAttribute("data-block") === "page") return readAll(node);
    const block = read(node);
    // Written by hand in a way the settings cannot say: keep every character of it as text.
    return block && compact(inDom(blockHtml(block)).innerHTML) === compact(node.outerHTML)
      ? [block]
      : [{ ...frame("0"), type: "text", html: node.outerHTML }];
  });
}

/** The blocks of a layout; nothing of the HTML is left out. */
export function readBlocks(html: string): Block[] {
  return readAll(inDom(sanitizeEmailHtml(html)), true);
}

// ----- changing --------------------------------------------------------------

/** A list of blocks: the page itself, or one column of a columns block. */
export type Place = { columns: string; column: number } | null;

export const samePlace = (a: Place, b: Place) =>
  a === b || (a !== null && b !== null && a.columns === b.columns && a.column === b.column);

export function blocksAt(blocks: readonly Block[], place: Place): readonly Block[] {
  if (!place) return blocks;
  const owner = blocks.find((block) => block.id === place.columns);
  return owner?.type === "columns" ? (owner.columns[place.column] ?? []) : [];
}

function changeAt(
  blocks: readonly Block[],
  place: Place,
  change: (list: readonly Block[]) => readonly Block[],
): Block[] {
  if (!place) return [...change(blocks)];
  return blocks.map((block) =>
    block.id === place.columns && block.type === "columns"
      ? {
          ...block,
          columns: block.columns.map((column, index) =>
            index === place.column ? (change(column) as LeafBlock[]) : column,
          ),
        }
      : block,
  );
}

export function findBlock(
  blocks: readonly Block[],
  id: string,
): { block: Block; place: Place; index: number } | null {
  for (const [index, block] of blocks.entries()) {
    if (block.id === id) return { block, place: null, index };
    if (block.type !== "columns") continue;
    for (const [column, list] of block.columns.entries()) {
      const at = list.findIndex((entry) => entry.id === id);
      const found = list[at];
      if (found) return { block: found, place: { columns: block.id, column }, index: at };
    }
  }
  return null;
}

export const insertBlock = (
  blocks: readonly Block[],
  block: Block,
  place: Place,
  index: number,
): Block[] =>
  // Columns inside columns would be too narrow to read.
  block.type === "columns" && place
    ? [...blocks]
    : changeAt(blocks, place, (list) => [...list.slice(0, index), block, ...list.slice(index)]);

export function removeBlock(blocks: readonly Block[], id: string): Block[] {
  const found = findBlock(blocks, id);
  return found
    ? changeAt(blocks, found.place, (list) => list.filter((block) => block.id !== id))
    : [...blocks];
}

export function updateBlock(blocks: readonly Block[], next: Block): Block[] {
  const found = findBlock(blocks, next.id);
  return found
    ? changeAt(blocks, found.place, (list) =>
        list.map((block) => (block.id === next.id ? next : block)),
      )
    : [...blocks];
}

/** Puts a block before position `index` of a list, counted while it is still in its old place. */
export function moveBlock(
  blocks: readonly Block[],
  id: string,
  place: Place,
  index: number,
): Block[] {
  const found = findBlock(blocks, id);
  if (!found || (found.block.type === "columns" && place)) return [...blocks];
  const shift = samePlace(found.place, place) && found.index < index ? 1 : 0;
  return insertBlock(removeBlock(blocks, id), found.block, place, index - shift);
}

/** One step up or down, through the columns on the way. */
export function stepBlock(blocks: readonly Block[], id: string, step: 1 | -1): Block[] {
  const found = findBlock(blocks, id);
  if (!found) return [...blocks];
  const { block, place, index } = found;
  const list = blocksAt(blocks, place);
  const beside = list[index + step];
  const start = (target: Place) => (step > 0 ? 0 : blocksAt(blocks, target).length);
  if (beside?.type === "columns" && block.type !== "columns") {
    const target = { columns: beside.id, column: step > 0 ? 0 : beside.columns.length - 1 };
    return moveBlock(blocks, id, target, start(target));
  }
  if (beside) return moveBlock(blocks, id, place, step > 0 ? index + 2 : index - 1);
  if (!place) return [...blocks];
  const owner = blocks.findIndex((entry) => entry.id === place.columns);
  const columns = (blocks[owner] as ColumnsBlock).columns.length;
  const next = { ...place, column: place.column + step };
  if (next.column >= 0 && next.column < columns) return moveBlock(blocks, id, next, start(next));
  return moveBlock(blocks, id, null, step > 0 ? owner + 1 : owner);
}

/** Fewer columns keep their content: it moves into the last one that stays. */
export function setColumnCount(block: ColumnsBlock, count: number): ColumnsBlock {
  const kept = block.columns.slice(0, count);
  while (kept.length < count) kept.push([]);
  const rest = block.columns.slice(count).flat();
  const last = kept[count - 1] ?? [];
  return { ...block, columns: [...kept.slice(0, -1), [...last, ...rest]] };
}

export function copyBlock(block: Block): Block {
  return block.type === "columns"
    ? {
        ...block,
        id: newId(),
        columns: block.columns.map((column) => column.map((leaf) => ({ ...leaf, id: newId() }))),
      }
    : { ...block, id: newId() };
}
