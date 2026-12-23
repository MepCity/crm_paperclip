"use client";

import { formatCurrency, formatDate, formatNumber } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { homeCurrencyCode } from "@/lib/records/record-format";
import type { ModuleScreenDefinition } from "@/modules/types";
import { DISCOUNT_FIRST_FIELDS } from "../line-items/line-item-model";
import { PrintToolbar } from "./print-toolbar";
import "./print-page.css";

/** What differs between the printed documents; everything else has the same field names. */
const DOCUMENTS = {
  Quotes: {
    items: "Quoted_Items",
    number: "Quote_Number",
    heading: "records.print.quoteNumber",
    dates: { Valid_Till: "records.print.validTill" },
  },
  Sales_Orders: {
    items: "Ordered_Items",
    number: "SO_Number",
    heading: "records.print.salesOrderNumber",
    dates: { Due_Date: "records.print.dueDate" },
  },
  Purchase_Orders: {
    items: "Purchase_Items",
    number: "PO_Number",
    heading: "records.print.purchaseOrderNumber",
    dates: { PO_Date: "records.print.orderDate", Due_Date: "records.print.dueDate" },
  },
  Invoices: {
    items: "Invoiced_Items",
    number: "Invoice_Number",
    heading: "records.print.invoiceNumber",
    dates: { Invoice_Date: "records.print.invoiceDate", Due_Date: "records.print.dueDate" },
  },
} as const satisfies Record<
  string,
  { items: string; number: string; heading: MessageKey; dates: Record<string, MessageKey> }
>;

export const isPrintedDocument = (module: string): module is keyof typeof DOCUMENTS =>
  Object.hasOwn(DOCUMENTS, module);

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
  Description?: string | null;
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
  const display = useMetadataDisplayAdapter();
  const singular = display.getModuleSingular(definition.apiName, definition.singularLabel);
  const textOf = (field: string, key: MessageKey) =>
    display.getFieldText(definition.apiName, field, key);
  const document = isPrintedDocument(definition.apiName)
    ? DOCUMENTS[definition.apiName]
    : DOCUMENTS.Invoices;
  const fields = record.fields;
  // Documents are kept in the home currency (ADR 0016 §5).
  const currency = homeCurrencyCode(orgFormat);

  const recordNumber = (fields[document.number] as string | null) ?? undefined;
  const subject = (fields.Subject as string) ?? "";
  const dates = Object.entries(document.dates).flatMap(([name, label]) =>
    fields[name]
      ? [{ label: textOf(name, label), value: formatDate(fields[name] as string, orgFormat) }]
      : [],
  );

  const account = referenceName(fields.Account_Name);
  const contact = referenceName(fields.Contact_Name);
  const vendor = referenceName(fields.Vendor_Name);
  const billing = addressLines(fields, "Billing");
  const shipping = addressLines(fields, "Shipping");

  const rawLines = fields[document.items] as unknown as LineItemRow[] | undefined;
  const lines: LineItemRow[] = Array.isArray(rawLines) ? rawLines : [];

  const subTotal = (fields.Sub_Total as number) ?? 0;
  const discount = (fields.Discount as number) ?? 0;
  const tax = (fields.Tax as number) ?? 0;
  const adjustment = (fields.Adjustment as number) ?? 0;
  const grandTotal = (fields.Grand_Total as number) ?? 0;
  const terms = (fields.Terms_and_Conditions as string) ?? "";

  const taxRow = tax > 0 && (
    <tr key="tax">
      <td className="text-text-muted">{textOf("Tax", "records.print.tax")}</td>
      <td style={{ textAlign: "right" }}>{formatCurrency(tax, currency, orgFormat)}</td>
    </tr>
  );
  const discountRow = discount > 0 && (
    <tr key="discount">
      <td className="text-text-muted">{textOf("Discount", "records.print.discount")}</td>
      <td style={{ textAlign: "right" }}>{formatCurrency(discount, currency, orgFormat)}</td>
    </tr>
  );

  return (
    <div className="print-page" data-print-kind="inventory">
      <PrintToolbar title={subject || recordNumber || singular} moduleLabel={singular} />

      <div className="print-page__doc-header">
        <div>
          <div className="print-page__doc-org">{orgName}</div>
          <div className="mt-1 text-sm text-text-muted">{subject}</div>
        </div>
        <div className="print-page__doc-meta">
          <div className="print-page__doc-num">
            {t(document.heading, { number: recordNumber ?? record.id })}
          </div>
          {dates.map(({ label, value }) => (
            <div key={label} className="mt-1 text-sm text-text-muted">
              <span className="font-semibold">{label}: </span>
              {value}
            </div>
          ))}
        </div>
      </div>

      {(account || contact || vendor) && (
        <div className="mb-4 text-sm">
          {account && (
            <div>
              <span className="font-semibold">
                {textOf("Account_Name", "records.print.accountName")}:{" "}
              </span>
              {account}
            </div>
          )}
          {vendor && (
            <div>
              <span className="font-semibold">
                {textOf("Vendor_Name", "records.print.vendorName")}:{" "}
              </span>
              {vendor}
            </div>
          )}
          {contact && (
            <div>
              <span className="font-semibold">
                {textOf("Contact_Name", "records.print.contactName")}:{" "}
              </span>
              {contact}
            </div>
          )}
        </div>
      )}

      <div className="print-page__addresses">
        <AddressBlock
          title={textOf("Billing_Address", "records.print.billingAddress")}
          lines={billing}
          empty={t("records.print.noBillingAddress")}
        />
        <AddressBlock
          title={textOf("Shipping_Address", "records.print.shippingAddress")}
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
                <td>
                  {productName}
                  {line.Description ? (
                    <div className="text-text-muted whitespace-pre-line">{line.Description}</div>
                  ) : null}
                </td>
                <td style={{ textAlign: "right" }}>{formatNumber(qty, orgFormat)}</td>
                <td style={{ textAlign: "right" }}>{formatCurrency(price, currency, orgFormat)}</td>
                <td style={{ textAlign: "right" }}>
                  {disc ? formatCurrency(disc, currency, orgFormat) : "-"}
                </td>
                <td style={{ textAlign: "right" }}>
                  {lineTax ? formatCurrency(lineTax, currency, orgFormat) : "-"}
                </td>
                <td style={{ textAlign: "right" }}>{formatCurrency(total, currency, orgFormat)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="print-page__totals">
        <table className="print-page__totals-table">
          <tbody>
            <tr>
              <td className="text-text-muted">{textOf("Sub_Total", "records.print.subTotal")}</td>
              <td style={{ textAlign: "right" }}>
                {formatCurrency(subTotal, currency, orgFormat)}
              </td>
            </tr>
            {DISCOUNT_FIRST_FIELDS.includes(document.items)
              ? [discountRow, taxRow]
              : [taxRow, discountRow]}
            {adjustment !== 0 && (
              <tr>
                <td className="text-text-muted">
                  {textOf("Adjustment", "records.print.adjustment")}
                </td>
                <td style={{ textAlign: "right" }}>
                  {formatCurrency(adjustment, currency, orgFormat)}
                </td>
              </tr>
            )}
            <tr style={{ fontWeight: 600 }}>
              <td>{textOf("Grand_Total", "records.print.grandTotal")}</td>
              <td style={{ textAlign: "right" }}>
                {formatCurrency(grandTotal, currency, orgFormat)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {terms && (
        <div className="print-page__terms">
          <h3 className="font-semibold text-sm uppercase text-text-muted mb-1">
            {textOf("Terms_and_Conditions", "records.print.terms")}
          </h3>
          <p className="whitespace-pre-wrap text-sm">{terms}</p>
        </div>
      )}
    </div>
  );
}
