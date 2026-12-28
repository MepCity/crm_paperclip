import type { PageSetup, SPACES } from "./model";

/**
 * A template filled with one record: what the screen shows and what the PDF is written from. It
 * holds texts only, so whoever draws it needs no access to the record.
 */
export interface PrintLook {
  align: "left" | "center" | "right";
  background: string;
  space: keyof typeof SPACES;
}
export interface PrintColumn {
  title: string;
  align: "left" | "center" | "right";
  /** Share of the width; the rest goes to columns without one. */
  width: number | null;
}
/** The paper has a light background in every interface theme. */
export const PRODUCT_NOTE_COLOR = "#666666";
/** A long cell may need to flow across pages. */
export const LONG_CELL = 600;
export type PrintProductCell = { text: string; note?: string; bold?: true };
export const canSplitProductRow = (row: readonly PrintProductCell[]): boolean =>
  row.some(({ text, note = "" }) => text.length + note.length > LONG_CELL);

export type PrintLeaf = PrintLook &
  (
    | { type: "text"; html: string }
    /** `source` names a file of the reader: `logo` or the id of an uploaded image. */
    | { type: "image"; source: string; alt: string; width: number }
    | { type: "line"; color: string; thickness: number }
    | { type: "spacer"; height: number }
    | { type: "field"; label: string; above: boolean; value: string }
    | { type: "address"; title: string; lines: readonly string[]; empty: string }
    | { type: "table"; header: boolean; borders: boolean; rows: readonly (readonly string[])[] }
    | {
        type: "products";
        columns: readonly PrintColumn[];
        rows: readonly (readonly PrintProductCell[])[];
        headBackground: string;
        headColor: string;
        borders: "lines" | "grid" | "none";
        stripes: boolean;
      }
    | {
        type: "totals";
        rows: readonly { label: string; value: string; strong: boolean }[];
        width: number;
      }
    | { type: "signature"; title: string; width: number }
    | { type: "pageBreak" }
  );
export type PrintBlock =
  | PrintLeaf
  | (PrintLook & { type: "columns"; columns: readonly (readonly PrintLeaf[])[] });

export interface PrintDocument {
  /** The name of the file and of the page. */
  title: string;
  language: "en" | "tr";
  page: PageSetup;
  header: readonly PrintLeaf[];
  body: readonly PrintBlock[];
  footer: readonly PrintLeaf[];
  headerOn: "all" | "first";
  footerOn: "all" | "last";
}

/** Page numbers are only known when the pages are made, so they stay in the filled texts. */
export const PAGE_NUMBER = `\${Page.Number}`;
export const PAGE_COUNT = `\${Page.Count}`;
export const withPageNumbers = (text: string, page: string, count: string): string =>
  text.replaceAll(PAGE_NUMBER, page).replaceAll(PAGE_COUNT, count);

/** Every image a filled document shows. */
export const imageSources = ({ header, body, footer }: PrintDocument): string[] => [
  ...new Set(
    [...header, ...body, ...footer]
      .flatMap((block): readonly PrintBlock[] =>
        block.type === "columns" ? block.columns.flat() : [block],
      )
      .flatMap((block) => (block.type === "image" ? [block.source] : [])),
  ),
];
