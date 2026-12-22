"use client";

import { productLineDefaults } from "@crm/core/records/line-items";
import { useMemo } from "react";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import {
  emptyRow,
  type HeaderState,
  type LineRow,
  liveTotals,
  MAX_LINE_ITEMS,
  numberText,
  parseNumber,
} from "./line-item-model";
import "./line-items.css";
import { formatMoney } from "./money";
import { DiscountPopup, TaxPopup } from "./popups";
import { ProductPicker } from "./product-picker";

export interface LineItemEditorProps {
  /** Heading of the unit column group, e.g. "Quoted Items". */
  title: string;
  rows: readonly LineRow[];
  header: HeaderState;
  disabled?: boolean;
  /** Error text keyed `Field`, `[i].Field` as the service returns them. */
  errors?: Readonly<Record<string, string>>;
  onRowsChange: (rows: LineRow[]) => void;
  onHeaderChange: (header: HeaderState) => void;
}

export function LineItemEditor({
  title,
  rows,
  header,
  disabled,
  errors = {},
  onRowsChange,
  onHeaderChange,
}: LineItemEditorProps) {
  const format = useFormat();
  // Documents are kept in the home currency (ADR 0016 §5).
  const unit = `(${currencySymbol(format)})`;
  const t = useUiTranslations();
  const live = useMemo(() => liveTotals(rows, header, format), [rows, header, format]);
  const totals = live.totals;

  function patch(index: number, change: Partial<LineRow>) {
    onRowsChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  }
  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(target, 0, moved);
    onRowsChange(next);
  }
  const headerDiscountError = errors.Discount ?? errors.Discount_Percentage;
  const rowError = (index: number, field: string) => errors[`[${index}].${field}`];
  const rowLabel = (key: MessageKey, index: number) =>
    t("recordUi.lineItems.rowField", { field: t(key), n: index + 1 });

  const subTotal = totals?.Sub_Total ?? null;
  const headerDiscountPreview =
    header.discountMode === "percent"
      ? subTotal !== null
        ? Math.round(subTotal * (parseNumber(header.discountValue, format) ?? 0)) / 100
        : null
      : (parseNumber(header.discountValue, format) ?? 0);

  return (
    <div className="line-items" data-testid="line-item-editor">
      <table className="line-items__table" aria-label={title}>
        <thead>
          <tr>
            <th className="line-items__col-handle" aria-hidden />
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
            <th className="line-items__col-actions" aria-hidden />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const computed = live.lines[index];
            return (
              <tr key={row.key} data-line-row={index}>
                <td className="line-items__col-handle">
                  <button
                    type="button"
                    className="line-items__reorder"
                    aria-label={t("recordUi.lineItems.moveUp", { n: index + 1 })}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="line-items__reorder"
                    aria-label={t("recordUi.lineItems.moveDown", { n: index + 1 })}
                    disabled={disabled || index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                </td>
                <td className="line-items__col-serial">{index + 1}</td>
                <td className="line-items__col-product">
                  <ProductPicker
                    label={rowLabel("records.print.productName", index)}
                    value={row.product}
                    disabled={disabled}
                    invalid={Boolean(rowError(index, "Product_Name"))}
                    onPick={(product) => {
                      const defaults = productLineDefaults(product, {
                        Quantity: parseNumber(row.quantity, format) ?? undefined,
                      });
                      patch(index, {
                        product: defaults.Product_Name,
                        description: defaults.Description ?? "",
                        listPrice: numberText(defaults.List_Price, format),
                        quantity: numberText(defaults.Quantity, format),
                        taxes: (defaults.Line_Tax ?? []).map((tax) => tax.name),
                      });
                    }}
                  />
                  {rowError(index, "Product_Name") && (
                    <p className="line-items__error" role="alert">
                      {rowError(index, "Product_Name")}
                    </p>
                  )}
                </td>
                <td className="line-items__num">
                  <input
                    type="text"
                    inputMode="decimal"
                    className="line-items__input line-items__input--num"
                    aria-label={rowLabel("records.print.quantity", index)}
                    aria-invalid={Boolean(rowError(index, "Quantity")) || undefined}
                    disabled={disabled}
                    value={row.quantity}
                    onChange={(event) => patch(index, { quantity: event.target.value })}
                  />
                  {rowError(index, "Quantity") && (
                    <p className="line-items__error" role="alert">
                      {rowError(index, "Quantity")}
                    </p>
                  )}
                </td>
                <td className="line-items__num">
                  <input
                    type="text"
                    inputMode="decimal"
                    className="line-items__input line-items__input--num"
                    aria-label={rowLabel("records.print.listPrice", index)}
                    aria-invalid={Boolean(rowError(index, "List_Price")) || undefined}
                    disabled={disabled}
                    value={row.listPrice}
                    onChange={(event) => patch(index, { listPrice: event.target.value })}
                  />
                  {rowError(index, "List_Price") && (
                    <p className="line-items__error" role="alert">
                      {rowError(index, "List_Price")}
                    </p>
                  )}
                </td>
                <td className="line-items__num line-items__calc">
                  {formatMoney(computed?.Total ?? null, format)}
                </td>
                <td className="line-items__num">
                  <DiscountPopup
                    label={rowLabel("records.print.discount", index)}
                    mode={row.discountMode}
                    value={row.discountValue}
                    amount={computed?.Discount ?? null}
                    disabled={disabled}
                    onChange={(next) =>
                      patch(index, { discountMode: next.mode, discountValue: next.value })
                    }
                  />
                  {(rowError(index, "Discount") || rowError(index, "Discount_Percentage")) && (
                    <p className="line-items__error" role="alert">
                      {rowError(index, "Discount") ?? rowError(index, "Discount_Percentage")}
                    </p>
                  )}
                </td>
                <td className="line-items__num">
                  <TaxPopup
                    label={rowLabel("records.print.tax", index)}
                    selected={row.taxes}
                    product={row.product}
                    amount={computed?.Tax ?? null}
                    disabled={disabled}
                    onChange={(taxes) => patch(index, { taxes })}
                  />
                  {rowError(index, "Line_Tax") && (
                    <p className="line-items__error" role="alert">
                      {rowError(index, "Line_Tax")}
                    </p>
                  )}
                </td>
                <td className="line-items__num line-items__calc">
                  {formatMoney(computed?.Net_Total ?? null, format)}
                </td>
                <td className="line-items__col-actions">
                  <button
                    type="button"
                    className="line-items__delete"
                    aria-label={t("recordUi.lineItems.deleteRow", { n: index + 1 })}
                    disabled={disabled}
                    onClick={() => onRowsChange(rows.filter((_, i) => i !== index))}
                  >
                    <Icons.close aria-hidden className="line-items__delete-icon" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {errors[""] && (
        <p className="line-items__error" role="alert">
          {errors[""]}
        </p>
      )}
      <button
        type="button"
        className="line-items__add"
        disabled={disabled || rows.length >= MAX_LINE_ITEMS}
        onClick={() => onRowsChange([...rows, emptyRow()])}
      >
        <Icons.plus aria-hidden className="line-items__add-icon" />
        {t("recordUi.lineItems.addRow")}
      </button>
      <dl className="line-items__totals" aria-label={t("recordUi.lineItems.totals")}>
        <div>
          <dt>
            {t("records.print.subTotal")} {unit}
          </dt>
          <dd data-total="sub">{formatMoney(subTotal, format)}</dd>
        </div>
        <div>
          <dt>
            {t("records.print.discount")} {unit}
          </dt>
          <dd data-total="discount">
            <DiscountPopup
              label={t("records.print.discount")}
              mode={header.discountMode}
              value={header.discountValue}
              amount={totals?.Discount ?? headerDiscountPreview}
              disabled={disabled}
              onChange={(next) =>
                onHeaderChange({ ...header, discountMode: next.mode, discountValue: next.value })
              }
            />
            {headerDiscountError && (
              <p className="line-items__error" role="alert">
                {headerDiscountError}
              </p>
            )}
          </dd>
        </div>
        <div>
          <dt>
            {t("records.print.tax")} {unit}
          </dt>
          <dd data-total="tax">
            <TaxPopup
              label={t("records.print.tax")}
              selected={header.taxes}
              amount={totals?.Tax ?? null}
              disabled={disabled}
              onChange={(taxes) => onHeaderChange({ ...header, taxes })}
            />
          </dd>
        </div>
        <div>
          <dt>
            {t("records.print.adjustment")} {unit}
          </dt>
          <dd>
            <input
              type="text"
              inputMode="decimal"
              className="line-items__input line-items__input--num"
              aria-label={t("records.print.adjustment")}
              aria-invalid={Boolean(errors.Adjustment) || undefined}
              disabled={disabled}
              value={header.adjustment}
              onChange={(event) => onHeaderChange({ ...header, adjustment: event.target.value })}
            />
            {errors.Adjustment && (
              <p className="line-items__error" role="alert">
                {errors.Adjustment}
              </p>
            )}
          </dd>
        </div>
        <div className="line-items__grand">
          <dt>
            {t("records.print.grandTotal")} {unit}
          </dt>
          <dd data-total="grand">{formatMoney(totals?.Grand_Total ?? null, format)}</dd>
        </div>
      </dl>
    </div>
  );
}
