"use client";

import { formatCurrency, formatDate, formatNumber } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ModuleScreenDefinition } from "@/modules/types";
import { PrintToolbar } from "./print-toolbar";
import "./print-page.css";

interface InventoryRecordPrintProps {
  orgSlug: string;
  /** The organisation that issues the document. */
  orgName: string;
  definition: ModuleScreenDefinition;
  record: RecordData;
  orgFormat: import("@crm/core/format").FormatOptions;
}

interface LineItemRow {
  id?: string;
  Sequence_Number?: number;
  Product_Name?: { id?: string; name?: string } | string;
  Quantity?: number;
  List_Price?: number;
  Discount?: number;
  Tax?: number;
  Line_Tax?: readonly { name: string; percentage?: number }[];
  Total?: number;
  Net_Total?: number;
}

function referenceName(value: unknown): string {
  return typeof value === "object" && value !== null && "name" in value
    ? String(value.name ?? "")
    : "";
}

/** Flat, street, "city, state, zip" and country; blank parts are left out. */
function addressLines(fields: RecordData["fields"], prefix: "Billing" | "Shipping"): string[] {
  const part = (name: string) => String(fields[`${prefix}_${name}`] ?? "").trim();
  return [
    part("Flat_House_No_Building_Apartment_Name"),
    part("Street"),
    ["City", "State", "Code"].map(part).filter(Boolean).join(", "),
    part("Country"),
  ].filter(Boolean);
}

function AddressBlock({ title, lines, empty }: { title: string; lines: string[]; empty: string }) {
  return (
    <div>
      <h3 className="font-semibold text-sm uppercase text-text-muted mb-2">{title}</h3>
      {lines.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed address parts, never reordered
        <div key={index}>{line}</div>
      ))}
      {lines.length === 0 && <div className="text-text-muted italic text-sm">{empty}</div>}
    </div>
  );
}

export function InventoryRecordPrint({
  orgName,
  definition,
  record,
  orgFormat,
}: InventoryRecordPrintProps) {
  const t = useUiTranslations();
  const isQuote = definition.apiName === "Quotes";
  const fields = record.fields;

  const recordNumber = (isQuote ? fields.Quote_Number : fields.Invoice_Number) as
    | string
    | undefined;
  const subject = (fields.Subject as string) ?? "";
  const validTill =
    isQuote && fields.Valid_Till ? formatDate(fields.Valid_Till as string, orgFormat) : null;
  const invoiceDate =
    !isQuote && fields.Invoice_Date ? formatDate(fields.Invoice_Date as string, orgFormat) : null;
  const dueDate =
    !isQuote && fields.Due_Date ? formatDate(fields.Due_Date as string, orgFormat) : null;

  const account = referenceName(fields.Account_Name);
  const contact = referenceName(fields.Contact_Name);
  const billing = addressLines(fields, "Billing");
  const shipping = addressLines(fields, "Shipping");

  const rawLines = (isQuote ? fields.Quoted_Items : fields.Invoiced_Items) as
    | LineItemRow[]
    | undefined;
  const lines: LineItemRow[] = Array.isArray(rawLines) ? rawLines : [];

  const subTotal = (fields.Sub_Total as number) ?? 0;
  const discount = (fields.Discount as number) ?? 0;
  const tax = (fields.Tax as number) ?? 0;
  const adjustment = (fields.Adjustment as number) ?? 0;
  const grandTotal = (fields.Grand_Total as number) ?? 0;
  const terms = (fields.Terms_and_Conditions as string) ?? "";

  return (
    <div className="print-page" data-print-kind="inventory">
      <PrintToolbar
        title={subject || recordNumber || definition.singularLabel}
        moduleLabel={definition.singularLabel}
      />

      <div className="print-page__doc-header">
        <div>
          <div className="print-page__doc-org">{orgName}</div>
          <div className="mt-1 text-sm text-text-muted">{subject}</div>
        </div>
        <div className="print-page__doc-meta">
          <div className="print-page__doc-num">
            {t(isQuote ? "records.print.quoteNumber" : "records.print.invoiceNumber", {
              number: recordNumber ?? record.id,
            })}
          </div>
          {validTill && (
            <div className="mt-1 text-sm text-text-muted">
              <span className="font-semibold">{t("records.print.validTill")}: </span>
              {validTill}
            </div>
          )}
          {invoiceDate && (
            <div className="mt-1 text-sm text-text-muted">
              <span className="font-semibold">{t("records.print.invoiceDate")}: </span>
              {invoiceDate}
            </div>
          )}
          {dueDate && (
            <div className="text-sm text-text-muted">
              <span className="font-semibold">{t("records.print.dueDate")}: </span>
              {dueDate}
            </div>
          )}
        </div>
      </div>

      {(account || contact) && (
        <div className="mb-4 text-sm">
          {account && (
            <div>
              <span className="font-semibold">{t("records.print.accountName")}: </span>
              {account}
            </div>
          )}
          {contact && (
            <div>
              <span className="font-semibold">{t("records.print.contactName")}: </span>
              {contact}
            </div>
          )}
        </div>
      )}

      <div className="print-page__addresses">
        <AddressBlock
          title={t("records.print.billingAddress")}
          lines={billing}
          empty={t("records.print.noBillingAddress")}
        />
        <AddressBlock
          title={t("records.print.shippingAddress")}
          lines={shipping}
          empty={t("records.print.noShippingAddress")}
        />
      </div>

      <table className="print-page__table" aria-label={t("records.print.lineItems")}>
        <thead>
          <tr>
            <th style={{ width: 48 }}>#</th>
            <th>{t("records.print.productName")}</th>
            <th style={{ textAlign: "right", width: 80 }}>{t("records.print.quantity")}</th>
            <th style={{ textAlign: "right", width: 110 }}>{t("records.print.listPrice")}</th>
            <th style={{ textAlign: "right", width: 100 }}>{t("records.print.discount")}</th>
            <th style={{ textAlign: "right", width: 90 }}>{t("records.print.tax")}</th>
            <th style={{ textAlign: "right", width: 120 }}>{t("records.print.total")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const productName =
              typeof line.Product_Name === "object" && line.Product_Name !== null
                ? (line.Product_Name.name ?? line.Product_Name.id ?? "")
                : String(line.Product_Name ?? "");
            const qty = line.Quantity ?? 0;
            const price = line.List_Price ?? 0;
            const disc = line.Discount ?? 0;
            const lineTax = line.Tax ?? 0;
            const total = line.Net_Total ?? line.Total ?? 0;

            return (
              <tr key={line.id ?? index}>
                <td>{line.Sequence_Number ?? index + 1}</td>
                <td>{productName}</td>
                <td style={{ textAlign: "right" }}>{formatNumber(qty, orgFormat)}</td>
                <td style={{ textAlign: "right" }}>{formatCurrency(price, "TRY", orgFormat)}</td>
                <td style={{ textAlign: "right" }}>
                  {disc ? formatCurrency(disc, "TRY", orgFormat) : "-"}
                </td>
                <td style={{ textAlign: "right" }}>
                  {lineTax ? formatCurrency(lineTax, "TRY", orgFormat) : "-"}
                </td>
                <td style={{ textAlign: "right" }}>{formatCurrency(total, "TRY", orgFormat)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="print-page__totals">
        <table className="print-page__totals-table">
          <tbody>
            <tr>
              <td className="text-text-muted">{t("records.print.subTotal")}</td>
              <td style={{ textAlign: "right" }}>{formatCurrency(subTotal, "TRY", orgFormat)}</td>
            </tr>
            {discount > 0 && (
              <tr>
                <td className="text-text-muted">{t("records.print.discount")}</td>
                <td style={{ textAlign: "right" }}>{formatCurrency(discount, "TRY", orgFormat)}</td>
              </tr>
            )}
            {tax > 0 && (
              <tr>
                <td className="text-text-muted">{t("records.print.tax")}</td>
                <td style={{ textAlign: "right" }}>{formatCurrency(tax, "TRY", orgFormat)}</td>
              </tr>
            )}
            {adjustment !== 0 && (
              <tr>
                <td className="text-text-muted">{t("records.print.adjustment")}</td>
                <td style={{ textAlign: "right" }}>
                  {formatCurrency(adjustment, "TRY", orgFormat)}
                </td>
              </tr>
            )}
            <tr style={{ fontWeight: 600 }}>
              <td>{t("records.print.grandTotal")}</td>
              <td style={{ textAlign: "right" }}>{formatCurrency(grandTotal, "TRY", orgFormat)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {terms && (
        <div className="print-page__terms">
          <h3 className="font-semibold text-sm uppercase text-text-muted mb-1">
            {t("records.print.terms")}
          </h3>
          <p className="whitespace-pre-wrap text-sm">{terms}</p>
        </div>
      )}
    </div>
  );
}
