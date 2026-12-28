"use client";

import { cleanTemplateHtml } from "@crm/core/inventory-templates/html";
import { contentWidth, PAPER, SPACES } from "@crm/core/inventory-templates/model";
import {
  canSplitProductRow,
  type PrintBlock,
  type PrintDocument,
  type PrintLeaf,
  withPageNumbers,
} from "@crm/core/inventory-templates/print";
import type { CSSProperties, ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

/** Where the browser finds an image of a document: `logo` or the id of an uploaded one. */
export type ImageUrl = (source: string) => string;

const PX_PER_MM = 96 / 25.4;
const px = (millimetres: number) => `${Math.round(millimetres * PX_PER_MM)}px`;

/** The look of the paper itself; the editor and the finished document share it. */
export function sheetStyle(page: PrintDocument["page"]): CSSProperties & { width: number } {
  const [short, long] = PAPER[page.paper];
  const { top, right, bottom, left } = page.margins;
  return {
    width: contentWidth(page) + Math.round((left + right) * PX_PER_MM),
    minHeight: px(page.landscape ? short : long),
    padding: `${px(top)} ${px(right)} ${px(bottom)} ${px(left)}`,
    fontSize: page.textSize,
    color: page.color,
  };
}

const alone: Record<PrintLeaf["align"], CSSProperties> = {
  left: { marginRight: "auto" },
  center: { marginInline: "auto" },
  right: { marginLeft: "auto" },
};

/** The frame of a block: its ground and the space around it. */
export function blockStyle({
  align,
  background,
  space,
}: Pick<PrintLeaf, "align" | "background" | "space">): CSSProperties {
  return {
    textAlign: align,
    paddingBlock: SPACES[space],
    ...(background
      ? {
          backgroundColor: background,
          padding: 10,
          paddingBlock: undefined,
          marginBlock: SPACES[space],
        }
      : {}),
  };
}

export function PrintLeafView({ block, imageUrl }: { block: PrintLeaf; imageUrl: ImageUrl }) {
  if (block.type === "pageBreak") return <Break />;
  return (
    <div style={blockStyle(block)}>
      <Content block={block} imageUrl={imageUrl} />
    </div>
  );
}

function Break() {
  const t = useUiTranslations();
  return <div className="print-sheet__break">{t("inventoryTemplates.preview.pageBreak")}</div>;
}

const Html = ({ html }: { html: string }) => (
  <div
    className="print-text"
    // biome-ignore lint/security/noDangerouslySetInnerHtml: rebuilt from the allowlist.
    dangerouslySetInnerHTML={{ __html: cleanTemplateHtml(html) }}
  />
);

function Content({ block, imageUrl }: { block: PrintLeaf; imageUrl: ImageUrl }): ReactNode {
  const t = useUiTranslations();
  switch (block.type) {
    case "text":
      return <Html html={block.html} />;
    case "image":
      return (
        // biome-ignore lint/performance/noImgElement: a stored file of the organization, shown as it is.
        <img
          src={imageUrl(block.source)}
          alt={block.alt}
          style={{ display: "inline-block", width: block.width, maxWidth: "100%" }}
        />
      );
    case "line":
      return <div style={{ borderTop: `${block.thickness}px solid ${block.color}` }} />;
    case "spacer":
      return <div style={{ height: block.height }} />;
    case "field":
      return (
        <div style={{ whiteSpace: "pre-line" }}>
          {block.label ? <strong>{block.above ? block.label : `${block.label}: `}</strong> : null}
          {block.above ? <div>{block.value}</div> : block.value}
        </div>
      );
    case "address":
      return (
        <div>
          <strong>{block.title}</strong>
          {block.lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed address parts, never reordered
            <div key={index}>{line}</div>
          ))}
          {block.lines.length === 0 ? (
            <div style={{ fontStyle: "italic", color: "#777777" }}>{block.empty}</div>
          ) : null}
        </div>
      );
    case "table":
      return (
        <table className={`print-grid ${block.borders ? "print-grid--grid" : ""}`}>
          <tbody>
            {block.rows.map((row, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a row is its position.
              <tr key={at}>
                {row.map((cell, column) => {
                  const Cell = block.header && at === 0 ? "th" : "td";
                  return (
                    <Cell
                      // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its position.
                      key={column}
                      style={{
                        width: `${100 / row.length}%`,
                        textAlign: block.align,
                        ...(Cell === "th" ? { fontWeight: 700 } : {}),
                      }}
                    >
                      <Html html={cell} />
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "products": {
      const whole = block.columns.reduce((sum, { width }) => sum + (width ?? 0), 0);
      return (
        <table
          className={`print-grid print-grid--products ${block.borders === "none" ? "" : `print-grid--${block.borders}`}`}
          style={{ tableLayout: whole ? "fixed" : "auto" }}
          aria-label={t("records.print.lineItems")}
        >
          <thead>
            <tr style={{ backgroundColor: block.headBackground || undefined }}>
              {block.columns.map(({ title, align, width }, at) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
                  key={at}
                  scope="col"
                  style={{
                    textAlign: align,
                    fontWeight: 700,
                    color: block.headColor || undefined,
                    ...(whole ? { width: `${(100 * (width ?? 0)) / whole}%` } : {}),
                  }}
                >
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, at) => (
              <tr
                // biome-ignore lint/suspicious/noArrayIndexKey: a row is its position.
                key={at}
                data-print-splittable={canSplitProductRow(row) || undefined}
                style={{ backgroundColor: block.stripes && at % 2 === 1 ? "#f5f6f8" : undefined }}
              >
                {row.map(({ text, note, bold }, column) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its position.
                    key={column}
                    style={{ textAlign: block.columns[column]?.align, whiteSpace: "pre-line" }}
                  >
                    {bold ? <strong>{text}</strong> : text}
                    {note ? <div className="print-grid__product-note">{note}</div> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "totals":
      return (
        <table
          className="print-grid print-grid--lines"
          data-print-totals
          style={{ ...alone[block.align], width: block.width, maxWidth: "100%" }}
        >
          <tbody>
            {block.rows.map(({ label, value, strong }) => (
              <tr key={label} style={strong ? { fontWeight: 700 } : undefined}>
                <td style={{ textAlign: "left" }}>{label}</td>
                <td style={{ textAlign: "right" }}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "signature":
      return (
        <div
          style={{
            ...alone[block.align],
            width: block.width,
            maxWidth: "100%",
            paddingTop: 44,
            textAlign: "center",
          }}
        >
          <div style={{ borderTop: "1px solid #333333" }}>{block.title}</div>
        </div>
      );
    case "pageBreak":
      return null;
  }
}

function Block({ block, imageUrl }: { block: PrintBlock; imageUrl: ImageUrl }) {
  if (block.type !== "columns") return <PrintLeafView block={block} imageUrl={imageUrl} />;
  return (
    <div className="print-sheet__columns" style={blockStyle(block)}>
      {block.columns.map((column, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
        <div key={at}>
          {column.map((leaf, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a filled document does not change.
            <PrintLeafView key={index} block={leaf} imageUrl={imageUrl} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** On the screen the document is one long page; only the file knows its page numbers. */
const onScreen = (block: PrintBlock): PrintBlock => {
  const change = (text: string) => withPageNumbers(text, "1", "…");
  if (block.type === "text") return { ...block, html: change(block.html) };
  if (block.type === "field") return { ...block, value: change(block.value) };
  return block;
};

/** A filled document as it will be printed. */
export function PrintSheet({
  document: { page, header, body, footer },
  imageUrl,
  label,
}: {
  document: PrintDocument;
  imageUrl: ImageUrl;
  label: string;
}) {
  const style = sheetStyle(page);
  return (
    <section
      aria-label={label}
      className="print-sheet shadow-sm"
      style={{ ...style, "--print-sheet-width": `${style.width}px` } as CSSProperties}
    >
      {[...header, ...body, ...footer].map((block, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a filled document does not change.
        <Block key={at} block={onScreen(block)} imageUrl={imageUrl} />
      ))}
    </section>
  );
}
