/// <reference path="./pdfmake.d.ts" />
import type { Content, TableCell } from "pdfmake";
import type { HtmlElement, HtmlNode } from "./html";

/** Points per CSS pixel. */
export const PT = 0.75;
/** CSS `line-height: 1.35` for the embedded font, whose own lines are 1.17 high. */
export const LINE_HEIGHT = 1.35 / 1.17;
/** Size of the headings, in text sizes. The screen uses the same (`print-sheet.css`). */
export const HEADINGS: Readonly<Record<string, number>> = {
  h1: 1.8,
  h2: 1.45,
  h3: 1.2,
  h4: 1,
  h5: 1,
  h6: 1,
};
export const CELL_PADDING = 4;
/** A row this long may continue on the next page; every shorter one stays in one piece. */
export const LONG_CELL = 600;

const NAMED: Readonly<Record<string, string>> = {
  black: "#000000",
  white: "#ffffff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  red: "#ff0000",
  maroon: "#800000",
  orange: "#ffa500",
  yellow: "#ffff00",
  olive: "#808000",
  green: "#008000",
  lime: "#00ff00",
  teal: "#008080",
  aqua: "#00ffff",
  blue: "#0000ff",
  navy: "#000080",
  purple: "#800080",
  fuchsia: "#ff00ff",
};

/** A CSS colour as `#rrggbb`; undefined for one the file cannot show. */
export function hexColor(value: string | undefined): string | undefined {
  const text = value?.trim().toLowerCase() ?? "";
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/.exec(text);
  if (short)
    return `#${short
      .slice(1, 4)
      .map((digit) => digit.repeat(2))
      .join("")}`;
  const long = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(text);
  if (long) return `#${long[1]}`;
  const rgb = /^rgba?\(([^)]*)\)$/.exec(text)?.[1]?.split(",").map(Number);
  if (rgb) {
    if (rgb.length > 3 && rgb[3] === 0) return undefined;
    return `#${rgb
      .slice(0, 3)
      .map((part) =>
        Math.min(255, Math.max(0, part || 0))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  }
  return Object.hasOwn(NAMED, text) ? NAMED[text] : undefined;
}

const SIZE_WORDS: Readonly<Record<string, number>> = {
  "xx-small": 9,
  "x-small": 10,
  small: 13,
  medium: 16,
  large: 18,
  "x-large": 24,
  "xx-large": 32,
  "xxx-large": 48,
  smaller: 0.83,
  larger: 1.2,
};

function fontSize(value: string, parent: number): number {
  const word = SIZE_WORDS[value.toLowerCase()];
  const [, number, unit] = /^([\d.]+)(px|pt|em|rem|%)?$/i.exec(value.trim()) ?? [];
  const size =
    word !== undefined
      ? word < 2
        ? parent * word
        : word * PT
      : number === undefined
        ? parent
        : unit === "pt"
          ? Number(number)
          : unit === "em"
            ? parent * Number(number)
            : unit === "%"
              ? (parent * Number(number)) / 100
              : unit === "rem"
                ? 16 * PT * Number(number)
                : Number(number) * PT;
  return Number.isFinite(size) ? Math.min(96, Math.max(3, size)) : parent;
}

interface Run {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  background?: string;
  link?: string;
  sup?: boolean;
  sub?: boolean;
  size: number;
  align?: "left" | "center" | "right" | "justify";
  keepSpaces?: boolean;
}

const BLOCKS = new Set([
  ...["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "center"],
  ...["ul", "ol", "li", "table", "hr", "tr", "td", "th", "caption"],
]);
const ALIGN: Readonly<Record<string, Run["align"]>> = {
  left: "left",
  start: "left",
  center: "center",
  right: "right",
  end: "right",
  justify: "justify",
};
const BOLD = /^(?:bold|bolder|[6-9]00)$/;

function styled(element: HtmlElement, run: Run): Run {
  const { tag, style, attrs } = element;
  const next = { ...run };
  if (tag === "b" || tag === "strong" || tag === "th" || HEADINGS[tag]) next.bold = true;
  if (tag === "i" || tag === "em") next.italics = true;
  if (tag === "u") next.underline = true;
  if (tag === "s" || tag === "strike") next.strike = true;
  if (tag === "sup") next.sup = true;
  if (tag === "sub") next.sub = true;
  if (tag === "pre") next.keepSpaces = true;
  if (tag === "small") next.size = run.size * 0.83;
  if (tag === "center") next.align = "center";
  if (HEADINGS[tag]) next.size = run.size * (HEADINGS[tag] ?? 1);
  if (tag === "a" && attrs.href) {
    next.link = attrs.href;
    next.underline = true;
    next.color = "#1a5fb4";
  }
  if (style["font-weight"]) next.bold = BOLD.test(style["font-weight"]);
  if (style["font-style"]) next.italics = style["font-style"] !== "normal";
  const line = `${style["text-decoration"] ?? ""} ${style["text-decoration-line"] ?? ""}`;
  if (line.includes("underline")) next.underline = true;
  if (line.includes("line-through")) next.strike = true;
  if (style["font-size"]) next.size = fontSize(style["font-size"], run.size);
  next.color = hexColor(style.color) ?? next.color;
  // The colour behind a whole block or cell is drawn there, not behind each word.
  if (!BLOCKS.has(tag)) next.background = hexColor(style["background-color"]) ?? next.background;
  next.align = ALIGN[style["text-align"] ?? attrs.align ?? ""] ?? next.align;
  return next;
}

const isBlock = (node: HtmlNode): node is HtmlElement =>
  typeof node !== "string" && (BLOCKS.has(node.tag) || node.children.some(isBlock));

function inline(text: string, run: Run): Content {
  const decoration = [
    ...(run.underline ? ["underline" as const] : []),
    ...(run.strike ? ["lineThrough" as const] : []),
  ];
  return {
    text,
    fontSize: run.size,
    ...(run.bold ? { bold: true } : {}),
    ...(run.italics ? { italics: true } : {}),
    ...(run.color ? { color: run.color } : {}),
    ...(run.background ? { background: run.background } : {}),
    ...(run.sup ? { sup: true } : {}),
    ...(run.sub ? { sub: true } : {}),
    ...(run.link ? { link: run.link } : {}),
    ...(decoration.length ? { decoration } : {}),
    ...(run.keepSpaces ? { preserveLeadingSpaces: true } : {}),
  };
}

/** Cleaned HTML as parts of the file, in the order they stand. */
export function htmlContent(nodes: readonly HtmlNode[], size: number, align: Run["align"]) {
  return blocks(nodes, { size, align });
}

function blocks(nodes: readonly HtmlNode[], run: Run): Content[] {
  const out: Content[] = [];
  let line: Content[] = [];
  /** Spaces collapse as on a page: none at the start of a line, one between words. */
  let gap = true;
  const flush = (whole = false) => {
    if (line.length > 0 || whole) {
      out.push({
        text: line.length ? line : " ",
        alignment: run.align,
        lineHeight: LINE_HEIGHT,
        ...(line.length ? {} : { fontSize: run.size }),
      });
    }
    line = [];
    gap = true;
  };
  const words = (node: HtmlNode, now: Run) => {
    if (typeof node === "string") {
      let text = now.keepSpaces ? node : node.replace(/[ \t\r\n]+/g, " ");
      if (gap && !now.keepSpaces) text = text.replace(/^ /, "");
      if (!text) return;
      line.push(inline(breakable(text), now));
      gap = text.endsWith(" ");
      return;
    }
    if (node.tag === "br") {
      flush(line.length === 0);
      return;
    }
    const next = styled(node, now);
    for (const child of node.children) words(child, next);
  };
  for (const node of nodes) {
    if (!isBlock(node)) {
      words(node, run);
      continue;
    }
    flush();
    out.push(...part(node, styled(node, run)));
  }
  flush();
  return out;
}

function part(element: HtmlElement, run: Run): Content[] {
  const { tag, children } = element;
  if (tag === "hr") {
    const color =
      hexColor(/#[0-9a-f]+|rgba?\([^)]*\)/i.exec(element.style["border-top"] ?? "")?.[0]) ??
      "#cccccc";
    return [ruler(color, 1)];
  }
  if (tag === "table") {
    const table = htmlTable(element, run);
    return table ? [table] : [];
  }
  if (tag === "ul" || tag === "ol") {
    const items = children
      .filter((child): child is HtmlElement => typeof child !== "string")
      .map((child) => ({
        stack: child.tag === "li" ? blocks(child.children, styled(child, run)) : part(child, run),
      }));
    const list = { fontSize: run.size, margin: [0, 0, 0, 0] as [number, number, number, number] };
    return items.length ? [tag === "ul" ? { ul: items, ...list } : { ol: items, ...list }] : [];
  }
  const inner = blocks(children, run);
  // An empty paragraph is an empty line, as in the editor.
  const content = inner.length || tag === "div" || !BLOCKS.has(tag) ? inner : [blank(run.size)];
  const fill = hexColor(element.style["background-color"]);
  if (tag === "blockquote") return [{ stack: content, margin: [12 * PT, 0, 0, 0] }];
  if (fill) return [filled(content, fill, 0)];
  return content;
}

export const blank = (size: number): Content => ({
  text: " ",
  fontSize: size,
  lineHeight: LINE_HEIGHT,
});

/** A line as wide as the place it stands in. */
export const ruler = (color: string, thickness: number): Content => ({
  table: { widths: ["*"], body: [[{ text: "", fontSize: 1, lineHeight: 0.1 }]] },
  layout: {
    hLineWidth: (index) => (index === 0 ? thickness * PT : 0),
    hLineColor: () => color,
    vLineWidth: () => 0,
    paddingTop: () => 0,
    paddingBottom: () => 0,
    paddingLeft: () => 0,
    paddingRight: () => 0,
  },
});

/** Content on a coloured ground. */
export const filled = (stack: Content[], fillColor: string, padding: number): Content => ({
  table: { widths: ["*"], body: [[{ stack, fillColor }]] },
  layout: {
    hLineWidth: () => 0,
    vLineWidth: () => 0,
    paddingTop: () => padding,
    paddingBottom: () => padding,
    paddingLeft: () => padding,
    paddingRight: () => padding,
  },
});

/** A width of a cell or column; a share of the table stays one. */
function cellWidth(cell: HtmlElement): number | string {
  const value = cell.attrs.width ?? cell.style.width ?? "";
  const [, number, unit] = /^([\d.]+)(px|%)?$/.exec(value) ?? [];
  if (!number || Number(number) <= 0) return "*";
  return unit === "%" ? `${Math.min(100, Number(number))}%` : Number(number) * PT;
}

const SPAN_MAX = 50;
const span = (value: string | undefined) => Math.min(SPAN_MAX, Math.max(1, Number(value) || 1));

/**
 * Company names are often one long word of shortened ones ("AAA.BBB.SAN.TİC."), which the PDF
 * would write over the next column: it may break after a sign inside such a word.
 */
const breakable = (text: string) =>
  text.replace(/\S{20,}/g, (word) => word.replace(/[./_,&@-](?=\S)/g, "$&\u200b"));

/** Too much for one piece: a long text, many lines or a table inside. */
function isLong(cell: HtmlElement): boolean {
  let size = 0;
  const count = (nodes: readonly HtmlNode[]) => {
    for (const node of nodes) {
      if (typeof node === "string") size += node.length;
      else {
        size += node.tag === "table" ? LONG_CELL : 20;
        count(node.children);
      }
    }
  };
  count(cell.children);
  return size > LONG_CELL;
}

function htmlTable(table: HtmlElement, run: Run): Content | null {
  const rows: { cells: HtmlElement[]; head: boolean }[] = [];
  const captions: Content[] = [];
  const collect = (element: HtmlElement, head: boolean) => {
    for (const child of element.children) {
      if (typeof child === "string") continue;
      if (child.tag === "tr") {
        const cells = child.children.filter(
          (cell): cell is HtmlElement =>
            typeof cell !== "string" && (cell.tag === "td" || cell.tag === "th"),
        );
        if (cells.length) rows.push({ cells, head });
      } else if (child.tag === "caption") {
        captions.push(...blocks(child.children, { ...run, align: "center" }));
      } else if (["thead", "tbody", "tfoot"].includes(child.tag))
        collect(child, child.tag === "thead");
    }
  };
  collect(table, false);
  if (!rows.length) return captions.length ? { stack: captions } : null;

  const lined = Number(table.attrs.border) > 0 || Boolean(table.style.border);
  const grid: (TableCell | undefined)[][] = rows.map(() => []);
  const widths: (number | string)[] = [];
  for (const [at, row] of rows.entries()) {
    let column = 0;
    for (const cell of row.cells) {
      const line = grid[at] ?? [];
      while (line[column] !== undefined) column += 1;
      const colSpan = span(cell.attrs.colspan);
      const rowSpan = Math.min(span(cell.attrs.rowspan), rows.length - at);
      const style = styled(cell, cell.tag === "th" ? { ...run, bold: true } : run);
      const border = cell.style.border ?? cell.style["border-bottom"] ?? "";
      const none = /\bnone\b|^0/.test(border);
      const all = lined || Boolean(cell.style.border);
      const side = (name: string) => {
        const own = cell.style[`border-${name}`];
        return own ? !/\bnone\b|^0/.test(own) : all && !none;
      };
      const color = hexColor(/#[0-9a-f]+|rgba?\([^)]*\)/i.exec(border)?.[0]) ?? "#bbbbbb";
      const content = blocks(cell.children, style);
      const fill = hexColor(cell.style["background-color"] ?? cell.attrs.bgcolor);
      const vertical = cell.style["vertical-align"] ?? cell.attrs.valign;
      for (let down = 0; down < rowSpan; down += 1)
        for (let right = 0; right < colSpan; right += 1) {
          const target = grid[at + down];
          if (target) target[column + right] = {};
        }
      line[column] = {
        stack: content.length ? content : [blank(style.size)],
        ...(colSpan > 1 ? { colSpan } : {}),
        ...(rowSpan > 1 ? { rowSpan } : {}),
        ...(fill ? { fillColor: fill } : {}),
        ...(vertical === "middle" || vertical === "bottom" ? { verticalAlignment: vertical } : {}),
        border: [side("left"), side("top"), side("right"), side("bottom")],
        borderColor: [color, color, color, color],
      };
      if (colSpan === 1 && (widths[column] === undefined || widths[column] === "*"))
        widths[column] = cellWidth(cell);
      column += colSpan;
    }
  }
  const count = Math.max(...grid.map((line) => line.length));
  const none: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  const body = grid.map((line) =>
    Array.from({ length: count }, (_, at): TableCell => line[at] ?? { text: "", border: none }),
  );
  const heads = rows.findIndex((row) => !row.head);
  const headerRows = heads < 0 ? 0 : heads;
  return {
    stack: [
      ...captions,
      {
        table: {
          headerRows,
          dontBreakRows: !rows.some((row) => row.cells.some(isLong)),
          widths: Array.from({ length: count }, (_, at) => widths[at] ?? "*"),
          body,
        },
        layout: {
          hLineWidth: () => PT,
          vLineWidth: () => PT,
          paddingTop: () => CELL_PADDING * PT,
          paddingBottom: () => CELL_PADDING * PT,
          paddingLeft: () => CELL_PADDING * PT,
          paddingRight: () => CELL_PADDING * PT,
        },
      },
    ],
  };
}
