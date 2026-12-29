"use client";

import { type AmountFormat, formatCurrency, formatQuantity } from "@crm/core/format";
import type { LeafBlock, TemplateBlock } from "@crm/core/inventory-templates/model";
import type { PrintLeaf } from "@crm/core/inventory-templates/print";
import { Image } from "lucide-react";
import { type RefObject, useRef } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { homeCurrencyCode } from "@/lib/records/record-format";
import type { BlockView } from "@/modules/email-templates/block-stage";
import { RichTextEditor, type RichTextEditorHandle } from "@/modules/emails/rich-text-editor";
import { COLUMN_TITLES, LEFT_COLUMNS, TOTAL_LABELS } from "./labels";
import type { InventoryTemplatesPort } from "./port";
import { blockStyle, PrintLeafView } from "./print-sheet";

/** Numbers of the made-up products an unfilled table shows. */
const SAMPLE = [
  { quantity: 2, price: 1500 },
  { quantity: 1, price: 250 },
];

/** A block on the page of the editor: texts are written in place, the rest shows as it prints. */
export function InventoryBlockView({
  block,
  amountFormat,
  view: { place, index, choose },
  jumps,
  editor,
  port,
  hasLogo,
  fieldName,
  onText,
  onTextFocus,
  onTyped,
}: {
  block: Exclude<TemplateBlock, { type: "columns" }>;
  amountFormat?: AmountFormat;
  view: BlockView;
  /** Counts the steps back and forth; a text is read again after each. */
  jumps: number;
  editor: RefObject<RichTextEditorHandle | null>;
  port: InventoryTemplatesPort;
  hasLogo: boolean;
  fieldName: (path: string) => string;
  onText: (change: (block: TemplateBlock) => TemplateBlock, what: string) => void;
  onTextFocus: () => void;
  onTyped: (text: string) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const text = (html: string, label: string, onChange: (html: string) => void) => (
    <TextPart
      key={jumps}
      html={html}
      label={label}
      onFocus={(handle) => {
        editor.current = handle;
        onTextFocus();
      }}
      onChange={onChange}
      onTyped={onTyped}
    />
  );
  if (block.type === "text")
    return (
      <div style={blockStyle(block)}>
        {text(
          block.html,
          place
            ? t("modules.templates.blocks.columnText", {
                column: place.column + 1,
                position: index + 1,
              })
            : t("modules.templates.blocks.textAt", { position: index + 1 }),
          (html) =>
            onText(
              (current) => (current.type === "text" ? { ...current, html } : current),
              `${block.id}:text`,
            ),
        )}
      </div>
    );
  if (block.type === "table")
    return (
      <div style={blockStyle(block)}>
        <table className={`print-grid ${block.borders ? "print-grid--grid" : ""}`}>
          <tbody>
            {block.rows.map((row, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a row is its position.
              <tr key={at}>
                {row.map((cell, column) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its position.
                    key={column}
                    style={{
                      width: `${100 / row.length}%`,
                      textAlign: block.align,
                      fontWeight: block.header && at === 0 ? 700 : undefined,
                    }}
                  >
                    {text(
                      cell,
                      t("inventoryTemplates.settings.cell", { row: at + 1, column: column + 1 }),
                      (html) =>
                        onText(
                          (current) =>
                            current.type === "table"
                              ? {
                                  ...current,
                                  rows: current.rows.map((cells, y) =>
                                    y === at
                                      ? cells.map((old, x) => (x === column ? html : old))
                                      : cells,
                                  ),
                                }
                              : current,
                          `${block.id}:${at}:${column}`,
                        ),
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  const money = (value: number) =>
    formatCurrency(value, homeCurrencyCode(format), { ...format, amountFormat });
  function sample(leaf: Exclude<LeafBlock, { type: "text" | "table" }>): PrintLeaf | null {
    const { align, background, space } = leaf;
    const look = { align, background, space };
    switch (leaf.type) {
      case "image":
        return leaf.imageId
          ? { ...look, type: "image", source: leaf.imageId, alt: leaf.alt, width: leaf.width }
          : null;
      case "logo":
        return hasLogo
          ? {
              ...look,
              type: "image",
              source: "logo",
              alt: t("inventoryTemplates.logo"),
              width: leaf.width,
            }
          : null;
      case "field":
        return {
          ...look,
          type: "field",
          label: leaf.label === "none" ? "" : leaf.text || fieldName(leaf.field),
          above: leaf.label === "above",
          value: `«${fieldName(leaf.field)}»`,
        };
      case "address": {
        const isBilling = leaf.address === "Billing";
        return {
          ...look,
          type: "address",
          title:
            leaf.text ||
            t(isBilling ? "records.print.billingAddress" : "records.print.shippingAddress"),
          lines: ["…", "…"],
          empty: "",
        };
      }
      case "products":
        return {
          ...leaf,
          columns: leaf.columns.map(({ field, text: title }) => ({
            title: title || t(COLUMN_TITLES[field]),
            align: LEFT_COLUMNS.has(field) ? "left" : "right",
            width: null,
          })),
          rows: SAMPLE.map(({ quantity, price }, at) =>
            leaf.columns.map(({ field }) => {
              if (field === "Sequence_Number") return { text: String(at + 1) };
              if (field === "Product_Name")
                return {
                  text: t("records.print.productName"),
                  ...(leaf.boldProductName ? { bold: true as const } : {}),
                  ...(leaf.descriptions
                    ? { note: t("inventoryTemplates.columns.description") }
                    : {}),
                };
              if (LEFT_COLUMNS.has(field)) return { text: "…" };
              if (field === "Quantity") return { text: formatQuantity(quantity, format) };
              if (field === "List_Price") return { text: money(price) };
              if (field === "Discount" || field === "Tax" || field === "Line_Tax")
                return { text: "-" };
              return { text: money(quantity * price) };
            }),
          ),
        };
      case "totals": {
        const sum = SAMPLE.reduce((all, { quantity, price }) => all + quantity * price, 0);
        return {
          ...look,
          type: "totals",
          width: leaf.width,
          rows: leaf.rows.map((row) => ({
            label: t(TOTAL_LABELS[row]),
            value: money(row === "Sub_Total" || row === "Grand_Total" ? sum : 0),
            strong: row === "Grand_Total",
          })),
        };
      }
      case "signature":
        return {
          ...look,
          type: "signature",
          title: leaf.text || t("inventoryTemplates.signature"),
          width: leaf.width,
        };
      default:
        return leaf;
    }
  }
  const shown = sample(block);
  return (
    <button
      type="button"
      aria-label={t("modules.templates.blocks.choose", {
        name: t(`inventoryTemplates.blocks.${block.type}`),
      })}
      className="block min-h-4 w-full cursor-pointer text-left"
      onClick={choose}
    >
      {shown ? (
        <span className="block" inert>
          <PrintLeafView block={shown} imageUrl={port.imageUrl} />
        </span>
      ) : (
        <span className="flex h-20 items-center justify-center gap-2 bg-surface-muted text-sm text-text-muted">
          <Image className="size-6" aria-hidden />
          {block.type === "logo" ? t("inventoryTemplates.settings.noLogo") : null}
        </span>
      )}
    </button>
  );
}

function TextPart({
  html,
  label,
  onFocus,
  onChange,
  onTyped,
}: {
  html: string;
  label: string;
  onFocus: (editor: RichTextEditorHandle | null) => void;
  onChange: (html: string) => void;
  onTyped: (text: string) => void;
}) {
  const handle = useRef<RichTextEditorHandle>(null);
  return (
    <RichTextEditor
      ref={handle}
      label={label}
      initial={html}
      className="print-text min-h-5 outline-none"
      onFocus={() => onFocus(handle.current)}
      onChange={onChange}
      onTyped={onTyped}
    />
  );
}
