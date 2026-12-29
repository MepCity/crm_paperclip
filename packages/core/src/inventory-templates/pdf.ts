/// <reference path="./pdfmake.d.ts" />
import pdfmake, { type Content, type DocumentDefinition } from "pdfmake";
import fonts from "pdfmake/build/vfs_fonts.js";
import { readHtml } from "./html";
import { contentWidth, PAPER, SPACES } from "./model";
import { blank, filled, hexColor, htmlContent, LINE_HEIGHT, PT, ruler } from "./pdf-html";
import {
  canSplitProductRow,
  PAGE_COUNT,
  PRODUCT_NOTE_COLOR,
  type PrintBlock,
  type PrintDocument,
  type PrintLeaf,
  withPageNumbers,
} from "./print";

/** Space between columns and inside a coloured block, in pixels; the screen uses the same. */
export const COLUMN_GAP = 24;
export const FILL_PADDING = 10;
const PT_PER_MM = 72 / 25.4;
const FONT = "Roboto";

let ready = false;
/** The fonts come with the library. Nothing else is read: no file and no address. */
function library() {
  if (ready) return pdfmake;
  for (const [name, content] of Object.entries(fonts))
    pdfmake.sharedVirtualfs.writeFileSync(name, content, "base64");
  pdfmake.setFonts({
    [FONT]: {
      normal: "Roboto-Regular.ttf",
      bold: "Roboto-Medium.ttf",
      italics: "Roboto-Italic.ttf",
      bolditalics: "Roboto-MediumItalic.ttf",
    },
  });
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  ready = true;
  return pdfmake;
}

export type PdfImages = ReadonlyMap<string, { bytes: Uint8Array; mediaType: string }>;

const beside = (content: Content, width: number, align: PrintLeaf["align"]): Content => {
  const rest: Content = { text: "", width: "*" };
  return {
    columns: [
      ...(align === "left" ? [] : [rest]),
      { ...content, width },
      ...(align === "right" ? [] : [rest]),
    ],
  };
};

class Writer {
  private readonly size: number;
  private readonly full: number;

  constructor(
    page: PrintDocument["page"],
    private readonly images: PdfImages,
  ) {
    this.size = page.textSize * PT;
    this.full = contentWidth(page) * PT;
  }

  private text(text: string, style: Partial<Content> = {}): Content {
    return { text, fontSize: this.size, lineHeight: LINE_HEIGHT, ...style } as Content;
  }

  private inner(block: PrintBlock, room: number): Content[] {
    const { size } = this;
    switch (block.type) {
      case "text":
        return htmlContent(readHtml(block.html), size, block.align);
      case "image": {
        if (!this.images.has(block.source)) return [];
        const width = Math.min(block.width * PT, room);
        return [{ image: block.source, width, alignment: block.align }];
      }
      case "line":
        return [ruler(hexColor(block.color) ?? "#cccccc", block.thickness)];
      case "spacer":
        return [{ text: "", margin: [0, block.height * PT, 0, 0] }];
      case "field":
        return block.above
          ? [
              this.text(block.label, { bold: true, alignment: block.align }),
              this.text(block.value || " ", { alignment: block.align }),
            ]
          : [
              {
                text: [
                  ...(block.label ? [{ text: `${block.label}: `, bold: true }] : []),
                  { text: block.value },
                ],
                fontSize: size,
                lineHeight: LINE_HEIGHT,
                alignment: block.align,
              },
            ];
      case "address":
        return [
          this.text(block.title, { bold: true, alignment: block.align }),
          ...(block.lines.length ? block.lines : [block.empty]).map((line) =>
            this.text(line, {
              alignment: block.align,
              ...(block.lines.length ? {} : { italics: true, color: "#777777" }),
            }),
          ),
        ];
      case "table": {
        const count = block.rows[0]?.length ?? 0;
        if (!count) return [];
        return [
          {
            table: {
              headerRows: block.header && block.rows.length > 1 ? 1 : 0,
              widths: Array.from({ length: count }, () => "*"),
              body: block.rows.map((row, at) =>
                row.map((html) => {
                  const stack = htmlContent(readHtml(html), size, block.align);
                  return {
                    stack: stack.length ? stack : [blank(size)],
                    ...(block.header && at === 0 ? { bold: true } : {}),
                  };
                }),
              ),
            },
            layout: {
              hLineWidth: () => (block.borders ? PT : 0),
              vLineWidth: () => (block.borders ? PT : 0),
              hLineColor: () => "#cccccc",
              vLineColor: () => "#cccccc",
              paddingTop: () => 4 * PT,
              paddingBottom: () => 4 * PT,
              paddingLeft: () => 6 * PT,
              paddingRight: () => 6 * PT,
            },
          },
        ];
      }
      case "products": {
        const head = hexColor(block.headBackground);
        const headColor = hexColor(block.headColor);
        const grid = block.borders === "grid";
        const long = block.rows.some(canSplitProductRow);
        // The paddings and lines of the cells come off the shares.
        const count = block.columns.length;
        const usable = room - count * 12 * PT - (grid ? (count + 1) * PT : 0);
        const shares = block.columns.map((column) => column.width ?? 0);
        const whole = shares.reduce((sum, share) => sum + share, 0) || 1;
        return [
          {
            table: {
              headerRows: 1,
              dontBreakRows: !long,
              widths: shares.map((share) => Math.max(1, (usable * share) / whole)),
              body: [
                block.columns.map((column) => ({
                  ...this.text(column.title, { bold: true, alignment: column.align }),
                  ...(headColor ? { color: headColor } : {}),
                  ...(head ? { fillColor: head } : {}),
                })),
                ...block.rows.map((row) =>
                  row.map(({ text, note, bold }, at) => {
                    const alignment = block.columns[at]?.align;
                    const main = this.text(text, { alignment, bold });
                    return note
                      ? { stack: [main, this.text(note, { color: PRODUCT_NOTE_COLOR, alignment })] }
                      : main;
                  }),
                ),
              ],
            },
            layout: {
              hLineWidth: (at, node) =>
                block.borders === "none"
                  ? 0
                  : grid || at > 0 || node.table.body.length === 0
                    ? PT
                    : 0,
              vLineWidth: () => (grid ? PT : 0),
              hLineColor: () => "#cccccc",
              vLineColor: () => "#cccccc",
              fillColor: (row) => (block.stripes && row > 0 && row % 2 === 0 ? "#f5f6f8" : null),
              paddingTop: () => 5 * PT,
              paddingBottom: () => 5 * PT,
              paddingLeft: () => 6 * PT,
              paddingRight: () => 6 * PT,
            },
          },
        ];
      }
      case "totals": {
        const table: Content = {
          table: {
            widths: ["*", "auto"],
            body: block.rows.map(({ label, value, strong }) => [
              this.text(label, strong ? { bold: true } : {}),
              this.text(value, { alignment: "right", ...(strong ? { bold: true } : {}) }),
            ]),
          },
          layout: {
            hLineWidth: (at) => (at > 0 ? PT : 0),
            vLineWidth: () => 0,
            hLineColor: () => "#cccccc",
            paddingTop: () => 5 * PT,
            paddingBottom: () => 5 * PT,
            paddingLeft: () => 6 * PT,
            paddingRight: () => 6 * PT,
          },
          unbreakable: true,
        };
        return block.rows.length
          ? [beside(table, Math.min(block.width * PT, room), block.align)]
          : [];
      }
      case "signature":
        return [
          {
            ...beside(
              {
                stack: [
                  { text: "", margin: [0, 44 * PT, 0, 0] },
                  ruler("#333333", 1),
                  this.text(block.title, { alignment: "center" }),
                ],
              },
              Math.min(block.width * PT, room),
              block.align,
            ),
            unbreakable: true,
          },
        ];
      case "pageBreak":
        return [{ text: "", pageBreak: "after" }];
      case "columns": {
        const count = block.columns.length;
        const width = (room - (count - 1) * COLUMN_GAP * PT) / count;
        return [
          {
            columns: block.columns.map((column) => ({
              stack: column.flatMap((leaf) => this.block(leaf, width)),
              width,
            })),
            columnGap: COLUMN_GAP * PT,
          },
        ];
      }
    }
  }

  private block(block: PrintBlock, room: number): Content[] {
    const fill = hexColor(block.background);
    const padding = fill ? FILL_PADDING * PT : 0;
    const content = this.inner(block, room - 2 * padding);
    if (block.type === "pageBreak" || content.length === 0) return content;
    const space = SPACES[block.space] * PT;
    return [
      {
        stack: fill ? [filled(content, fill, padding)] : content,
        margin: [0, space, 0, space],
      },
    ];
  }

  blocks(blocks: readonly PrintBlock[]): Content[] {
    return blocks.flatMap((block) => this.block(block, this.full));
  }
}

const numbered = (blocks: readonly PrintLeaf[], page: number, count: number): PrintLeaf[] =>
  blocks.map((block) => {
    const change = (text: string) => withPageNumbers(text, String(page), String(count));
    if (block.type === "text") return { ...block, html: change(block.html) };
    if (block.type === "field") return { ...block, value: change(block.value) };
    return block.type === "table"
      ? { ...block, rows: block.rows.map((row) => row.map(change)) }
      : block;
  });

/** Writes the document as a PDF file. */
export async function writePdf(document: PrintDocument, images: PdfImages): Promise<Buffer> {
  const { page, header, footer, body } = document;
  const [paperWidth, paperHeight] = PAPER[page.paper];
  const upright = { width: paperWidth * PT_PER_MM, height: paperHeight * PT_PER_MM };
  const pageSize = page.landscape ? { width: upright.height, height: upright.width } : upright;
  const [top, right, bottom, left] = [
    page.margins.top,
    page.margins.right,
    page.margins.bottom,
    page.margins.left,
  ].map((millimetres) => millimetres * PT_PER_MM) as [number, number, number, number];
  const make = library();
  const writer = new Writer(page, images);
  const shared = {
    pageSize,
    defaultStyle: { color: hexColor(page.color) ?? "#222222", fontSize: page.textSize * PT },
    images: Object.fromEntries(
      [...images].map(([name, { bytes, mediaType }]) => [
        name,
        `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`,
      ]),
    ),
  } satisfies Partial<DocumentDefinition>;

  /** How high these parts become; the page keeps that much room for them. */
  async function height(blocks: readonly PrintLeaf[]): Promise<number> {
    if (blocks.length === 0) return 0;
    const end: Content = { text: " " };
    await make
      .createPdf({
        ...shared,
        pageMargins: [left, 0, right, 0],
        content: [...writer.blocks(numbered(blocks, 1000, 1000)), end],
      })
      .getBuffer();
    // More than a third of the page would leave none for the document.
    // One point more: a header that fills its room to the last fraction is left out.
    return Math.min((end.positions?.[0]?.top ?? 0) + 1, pageSize.height / 3);
  }
  const running = document.headerOn === "all";
  const [above, below] = await Promise.all([running ? height(header) : 0, height(footer)]);
  /** The file, with the number of pages it came to. */
  async function written(expected: number) {
    let pages = 0;
    const bytes = await make
      .createPdf({
        ...shared,
        pageMargins: [left, top + above, right, bottom + below],
        info: { title: document.title },
        language: document.language,
        content: [
          ...(running ? [] : writer.blocks(numbered(header, 1, expected))),
          ...writer.blocks(body),
          // A file without any content would have no page.
          { text: "", fontSize: 1 },
        ],
        header: (number, count) => {
          pages = count;
          return running && header.length > 0
            ? {
                stack: writer.blocks(numbered(header, number, count)),
                margin: [left, top, right, 0],
              }
            : null;
        },
        footer: (number, count) =>
          footer.length > 0 && (document.footerOn === "all" || number === count)
            ? { stack: writer.blocks(numbered(footer, number, count)), margin: [left, 0, right, 0] }
            : null,
      })
      .getBuffer();
    return { bytes, pages };
  }
  let file = await written(1);
  // A header that stands in the text itself is set before the pages are counted.
  if (!running && JSON.stringify(header).includes(PAGE_COUNT))
    for (let expected = 1, turn = 0; turn < 3 && file.pages !== expected; turn++) {
      expected = file.pages;
      file = await written(expected);
    }
  return file.bytes;
}

const PIXELS_MAX = 40_000_000;

/** Width and height a PNG or JPEG says it has; null when the start of the file does not tell. */
function pixels(bytes: Buffer): number | null {
  if (bytes.length > 24 && bytes.toString("latin1", 1, 4) === "PNG")
    return bytes.readUInt32BE(16) * bytes.readUInt32BE(20);
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return bytes.readUInt16BE(at + 5) * bytes.readUInt16BE(at + 7);
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** Whether a PDF can show this image, tried with a page of its own. */
export async function isPrintableImage(bytes: Uint8Array, mediaType: string): Promise<boolean> {
  const count = pixels(Buffer.from(bytes));
  if (count === null || count === 0 || count > PIXELS_MAX) return false;
  try {
    await library()
      .createPdf({
        pageSize: { width: 100, height: 100 },
        pageMargins: [0, 0, 0, 0],
        content: [{ image: "tried", width: 10 }],
        images: { tried: `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}` },
      })
      .getBuffer();
    return true;
  } catch {
    return false;
  }
}
