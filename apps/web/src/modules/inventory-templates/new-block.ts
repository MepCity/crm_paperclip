import {
  contentWidth,
  DEFAULT_PAGE,
  isDocumentModule,
  type LeafBlock,
  type PageSetup,
  type TemplateBlock,
  TOTAL_ROWS,
} from "@crm/core/inventory-templates/model";
import { STANDARD_COLUMNS } from "@crm/core/inventory-templates/ready";
import { escapeHtml } from "@crm/core/mail/merge";
import type { MessageKey } from "@/i18n/catalogs";
import { newId } from "@/modules/email-templates/block-list";

export const LABEL_PLACE = "before";

export type BlockType = TemplateBlock["type"];

/** A block as it comes from the palette. */
export function newBlock(
  type: BlockType,
  module: string,
  t: (key: MessageKey) => string,
  page: PageSetup = DEFAULT_PAGE,
): TemplateBlock {
  const look = { id: newId(), align: "left", background: "", space: "medium" } as const;
  const text = (key: MessageKey) => `<p>${escapeHtml(t(key))}</p>`;
  switch (type) {
    case "text":
      return { ...look, type, html: text("inventoryTemplates.sample.text") };
    case "image":
      return { ...look, type, imageId: null, alt: "", width: 200 };
    case "logo":
      return { ...look, type, width: 140 };
    case "line":
      return { ...look, type, color: "#cccccc", thickness: 1 };
    case "spacer":
      return { ...look, space: "none", type, height: 24 };
    case "field":
      return {
        ...look,
        space: "small",
        type,
        field: isDocumentModule(module) ? `${module}.Subject` : "Document.Title",
        label: LABEL_PLACE,
        text: "",
        keepEmpty: false,
      };
    case "address":
      return { ...look, type, address: "Billing", text: "" };
    case "table":
      return {
        ...look,
        type,
        header: true,
        borders: true,
        rows: [0, 1, 2].map(() => [0, 1].map(() => text("inventoryTemplates.sample.cell"))),
      };
    case "products":
      return {
        ...look,
        type,
        columns: STANDARD_COLUMNS.map((field) => ({ field, text: "" })),
        descriptions: true,
        headBackground: "#eeeeee",
        headColor: "",
        borders: "lines",
        stripes: false,
      };
    case "totals":
      return {
        ...look,
        align: "right",
        type,
        rows: [...TOTAL_ROWS],
        keepZero: false,
        width: Math.min(300, Math.max(100, contentWidth(page))),
      };
    case "signature":
      return { ...look, type, text: "", width: 200 };
    case "pageBreak":
      return { ...look, space: "none", type };
    case "columns":
      return {
        ...look,
        type,
        columns: [0, 1].map(() => [newBlock("text", module, t) as LeafBlock]),
      };
  }
}

/** Keeps the cells that still fit; new ones are empty. */
export function resizeTable(
  rows: readonly (readonly string[])[],
  rowCount: number,
  columnCount: number,
): string[][] {
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from({ length: columnCount }, (_, column) => rows[row]?.[column] ?? ""),
  );
}
