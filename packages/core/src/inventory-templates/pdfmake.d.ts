/** The parts of the PDF library this module uses; the package brings no types. */
declare module "pdfmake" {
  type Margins = [number, number, number, number];
  interface Style {
    alignment?: "left" | "center" | "right" | "justify" | undefined;
    background?: string;
    bold?: boolean;
    color?: string;
    decoration?: readonly ("underline" | "lineThrough")[];
    fontSize?: number;
    italics?: boolean;
    lineHeight?: number;
    link?: string;
    margin?: Margins;
    pageBreak?: "before" | "after";
    preserveLeadingSpaces?: boolean;
    sub?: boolean;
    sup?: boolean;
    unbreakable?: boolean;
    width?: number | string;
    /** Written by the layout. */
    positions?: { pageNumber: number; top: number }[];
  }
  interface CellStyle {
    border?: [boolean, boolean, boolean, boolean];
    borderColor?: [string, string, string, string];
    colSpan?: number;
    fillColor?: string;
    rowSpan?: number;
    verticalAlignment?: "middle" | "bottom";
  }
  interface TableLayout {
    hLineWidth?: (index: number, node: { table: { body: unknown[] } }) => number;
    vLineWidth?: (index: number) => number;
    hLineColor?: (index: number) => string;
    vLineColor?: (index: number) => string;
    fillColor?: (row: number) => string | null;
    paddingTop?: () => number;
    paddingBottom?: () => number;
    paddingLeft?: (index: number) => number;
    paddingRight?: (index: number) => number;
  }
  type Node =
    | { text: string | Content[] }
    | { stack: Content[] }
    | { columns: Content[]; columnGap?: number }
    | { ul: Content[] }
    | { ol: Content[] }
    | { image: string }
    | {
        table: {
          headerRows?: number;
          dontBreakRows?: boolean;
          widths: (number | string)[];
          body: TableCell[][];
        };
        layout?: TableLayout;
      };
  export type Content = Node & Style;
  export type TableCell = (Content & CellStyle) | Record<string, never>;
  export interface DocumentDefinition {
    pageSize: { width: number; height: number };
    pageMargins: Margins;
    content: Content[];
    header?: (page: number, count: number) => Content | null;
    footer?: (page: number, count: number) => Content | null;
    defaultStyle?: Style;
    images?: Record<string, string>;
    info?: { title: string };
    language?: string;
  }
  const pdfmake: {
    sharedVirtualfs: { writeFileSync(name: string, content: string, encoding: "base64"): void };
    setFonts(fonts: Record<string, Record<string, string>>): void;
    setUrlAccessPolicy(allowed: (url: string) => boolean): void;
    setLocalAccessPolicy(allowed: (path: string) => boolean): void;
    createPdf(definition: DocumentDefinition): { getBuffer(): Promise<Buffer> };
  };
  export default pdfmake;
}
declare module "pdfmake/build/vfs_fonts.js" {
  const fonts: Record<string, string>;
  export default fonts;
}
