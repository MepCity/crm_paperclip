"use client";

import { formatNumberInput } from "@crm/core/format";
import type { LineProductRule } from "@crm/core/records/cpq";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import { formatMoney } from "./money";
import { LineRuleName, ProductRuleName } from "./rule-name";
import "@/components/parts.css";

export interface LineItemTableProps {
  /** The document the lines belong to. */
  module?: string;
  title: string;
  /** Lists the document discount before the tax in the totals. */
  discountFirst?: boolean;
  /** Rows exactly as stored on the record. */
  items: readonly Record<string, unknown>[];
  totals: {
    Sub_Total?: unknown;
    Discount?: unknown;
    Tax?: unknown;
    Adjustment?: unknown;
    Grand_Total?: unknown;
  };
}

const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** Read-only variant for detail pages. Server values are shown as stored. */
export function LineItemTable({
  module = "",
  title,
  items,
  totals,
  discountFirst = false,
}: LineItemTableProps) {
  const format = useFormat();
  // Documents are kept in the home currency (ADR 0016 §5).
  const unit = `(${currencySymbol(format)})`;
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const textOf = (field: string, key: MessageKey) => adapter.getFieldText(module, field, key);
  const taxRow = (
    <div key="tax">
      <dt>
        {textOf("Tax", "records.print.tax")} {unit}
      </dt>
      <dd data-total="tax">{formatMoney(num(totals.Tax) ?? 0, format)}</dd>
    </div>
  );
  const discountRow = (
    <div key="discount">
      <dt>
        {textOf("Discount", "records.print.discount")} {unit}
      </dt>
      <dd data-total="discount">{formatMoney(num(totals.Discount) ?? 0, format)}</dd>
    </div>
  );
  return (
    <div className="line-items line-items--readonly" data-testid="line-item-table">
      <div className="line-items__scroll">
        <table
          className="line-items__table"
          aria-label={adapter.getLayoutSectionLabel(module, title)}
        >
          <thead>
            <tr>
              <th className="line-items__col-serial">{t("recordUi.lineItems.serialNumber")}</th>
              <th className="line-items__col-product">{t("records.print.productName")}</th>
              <th className="line-items__num">{t("records.print.quantity")}</th>
              <th className="line-items__num">
                {t("records.print.listPrice")} {unit}
              </th>
              <th className="line-items__num">
                {t("records.convert.amount")} {unit}
              </th>
              <th className="line-items__num">
                {t("records.print.discount")} {unit}
              </th>
              <th className="line-items__num">
                {t("records.print.tax")} {unit}
              </th>
              <th className="line-items__num">
                {t("records.print.total")} {unit}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={String(item.id ?? index)}>
                <td className="line-items__col-serial">
                  {String(item.Sequence_Number ?? index + 1)}
                </td>
                <td className="line-items__col-product">
                  {(item.Product_Name as { name?: string } | null)?.name ?? ""}
                  {item.Product_Rule ? (
                    <ProductRuleName rule={item.Product_Rule as LineProductRule} />
                  ) : null}
                  {typeof item.Description === "string" && item.Description ? (
                    <p className="line-items__description-text">{item.Description}</p>
                  ) : null}
                </td>
                <td className="line-items__num">{formatNumberInput(num(item.Quantity), format)}</td>
                {/* Money shows the currency's two decimals, as in lists and print; the stored price keeps its precision. */}
                <td className="line-items__num">
                  {formatMoney(num(item.List_Price), format)}
                  <LineRuleName item={item} field="List_Price" />
                </td>
                <td className="line-items__num">{formatMoney(num(item.Total), format)}</td>
                <td className="line-items__num">
                  {formatMoney(num(item.Discount), format)}
                  <LineRuleName item={item} field="Discount" />
                </td>
                <td className="line-items__num">{formatMoney(num(item.Tax), format)}</td>
                <td className="line-items__num">{formatMoney(num(item.Net_Total), format)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="line-items__totals" aria-label={t("recordUi.lineItems.totals")}>
        <div>
          <dt>
            {textOf("Sub_Total", "records.print.subTotal")} {unit}
          </dt>
          <dd data-total="sub">{formatMoney(num(totals.Sub_Total), format)}</dd>
        </div>
        {discountFirst ? [discountRow, taxRow] : [taxRow, discountRow]}
        <div>
          <dt>
            {textOf("Adjustment", "records.print.adjustment")} {unit}
          </dt>
          <dd data-total="adjustment">{formatMoney(num(totals.Adjustment) ?? 0, format)}</dd>
        </div>
        <div className="line-items__grand">
          <dt>
            {textOf("Grand_Total", "records.print.grandTotal")} {unit}
          </dt>
          <dd data-total="grand">{formatMoney(num(totals.Grand_Total), format)}</dd>
        </div>
      </dl>
    </div>
  );
}
