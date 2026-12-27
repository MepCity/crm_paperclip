"use client";

import { percentOf } from "@crm/core/records/decimal";
import { productLineDefaults } from "@crm/core/records/line-items";
import { priceBookUnitPrice } from "@crm/core/records/price-books";
import type { TaxDefinition } from "@crm/core/records/tax";
import { GripVertical } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { currencySymbol, homeDecimals } from "@/lib/records/record-format";
import {
  emptyRow,
  type HeaderState,
  isEmptyLine,
  type LineRow,
  liveTotals,
  MAX_LINE_ITEMS,
  numberText,
  parseNumber,
  ruleLocks,
} from "./line-item-model";
import "@/components/parts.css";
import { AddGuided } from "./add-guided";
import { formatMoney } from "./money";
import { DiscountPopup, TaxPopup } from "./popups";
import { PriceBookPicker } from "./price-book-picker";
import { ProductPicker } from "./product-picker";
import { ProductRuleName, RuleName } from "./rule-name";
import type { TaxesState } from "./use-taxes";

export interface LineItemEditorProps {
  /** The document the lines belong to. */
  module?: string;
  /** Heading of the unit column group, e.g. "Quoted Items". */
  title: string;
  labels?: Readonly<Record<string, string>>;
  rows: readonly LineRow[];
  header: HeaderState;
  /** Taxes of the organisation. */
  taxes: readonly TaxDefinition[];
  /** Totals stay blank while a chosen tax has no known rate. */
  taxesState?: TaxesState;
  onReloadTaxes?: () => void;
  /** Lists the document discount before the tax in the totals. */
  discountFirst?: boolean;
  disabled?: boolean;
  /** Error text keyed `Field`, `[i].Field` as the service returns them. */
  errors?: Readonly<Record<string, string>>;
  onRowsChange: (rows: LineRow[]) => void;
  onHeaderChange: (header: HeaderState) => void;
}

export function LineItemEditor({
  module = "",
  title,
  labels,
  rows,
  header,
  taxes,
  taxesState = "ready",
  onReloadTaxes,
  discountFirst = false,
  disabled,
  errors = {},
  onRowsChange,
  onHeaderChange,
}: LineItemEditorProps) {
  const format = useFormat();
  // Documents are kept in the home currency (ADR 0016 §5).
  const currency = currencySymbol(format);
  const unit = <span className="line-items__unit">({currency})</span>;
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const textOf = (field: string, key: MessageKey) =>
    labels?.[field] ?? adapter.getFieldText(module, field, key);
  const service = useOptionalClientRecordService();
  const mayUseBooks = useModulePermission("Price_Books", "view") && Boolean(service?.priceBooksOf);
  const captionId = useId();
  const filled = useMemo(() => rows.filter((row) => !isEmptyLine(row)), [rows]);
  const live = useMemo(
    () => liveTotals(filled, header, format, taxes),
    [filled, header, format, taxes],
  );
  const computedByKey = new Map(filled.map((row, index) => [row.key, live.lines[index]]));
  const dragged = useRef<string | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const focusAfterDelete = useRef<number | null>(null);
  useLayoutEffect(() => {
    const index = focusAfterDelete.current;
    if (index === null) return;
    focusAfterDelete.current = null;
    const rowMenu = editor.current?.querySelector<HTMLButtonElement>(
      `[data-line-row="${Math.min(index, rows.length - 1)}"] .line-items__row-menu`,
    );
    (rowMenu ?? editor.current?.querySelector<HTMLButtonElement>(".line-items__add"))?.focus();
  }, [rows]);
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  }, [rows]);
  const booksOf = (productId: string) =>
    service?.priceBooksOf?.(productId) ?? Promise.resolve({ listPrice: null, books: [] });

  /** A price from a price book follows the quantity. The service calculates it again on save. */
  async function reprice(key: string, productId: string, bookId: string, quantity: string) {
    const value = parseNumber(quantity, format);
    if (!value || !(value > 0)) return;
    const offer = await booksOf(productId).catch(() => null);
    const book = offer?.books.find((candidate) => candidate.id === bookId);
    // A book that cannot price the line any more leaves it: what the user sees is what is saved.
    const change: Partial<LineRow> =
      book && offer?.listPrice != null
        ? { listPrice: numberText(priceBookUnitPrice(book, offer.listPrice, value), format) }
        : { priceBook: null };
    // Only when the row still asks for this price; it may have changed while the answer came.
    onRowsChange(
      latest.current.map((row) =>
        row.key === key &&
        row.quantity === quantity &&
        row.priceBook?.id === bookId &&
        row.product?.id === productId
          ? { ...row, ...change }
          : row,
      ),
    );
  }
  const totals = live.totals;

  function patch(index: number, change: Partial<LineRow>) {
    onRowsChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  }
  function move(index: number, target: number) {
    if (disabled || index < 0 || index === target || target < 0 || target >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(target, 0, moved);
    onRowsChange(next);
  }
  const ruleNote = (row: LineRow, field: "List_Price" | "Discount") =>
    row.rule && ruleLocks(row, field, format)
      ? t("cpq.price.locked", { name: row.rule.name })
      : undefined;
  const headerDiscountError = errors.Discount ?? errors.Discount_Percentage;
  const rowError = (index: number, field: string) => errors[`[${index}].${field}`];
  const rowLabel = (key: MessageKey, index: number, field?: string) =>
    t("recordUi.lineItems.rowField", { field: field ? textOf(field, key) : t(key), n: index + 1 });

  const subTotal = totals?.Sub_Total ?? null;
  const headerDiscountPreview =
    header.discountMode === "percent"
      ? subTotal !== null
        ? percentOf(subTotal, parseNumber(header.discountValue, format) ?? 0, homeDecimals(format))
        : null
      : (parseNumber(header.discountValue, format) ?? 0);

  const taxRow = (
    <div key="tax">
      <dt>
        {textOf("Tax", "records.print.tax")} {unit}
      </dt>
      <dd data-total="tax">
        <TaxPopup
          label={textOf("Tax", "records.print.tax")}
          selected={header.taxes}
          taxes={taxes}
          state={taxesState}
          rates={header.rates}
          amount={totals?.Tax ?? null}
          disabled={disabled}
          onChange={(taxes) => onHeaderChange({ ...header, taxes })}
        />
        {errors.Header_Tax && (
          <p className="line-items__error" role="alert">
            {errors.Header_Tax}
          </p>
        )}
      </dd>
    </div>
  );
  const discountRow = (
    <div key="discount">
      <dt>
        {textOf("Discount", "records.print.discount")} {unit}
      </dt>
      <dd data-total="discount">
        <DiscountPopup
          label={textOf("Discount", "records.print.discount")}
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
  );

  return (
    <div ref={editor} className="line-items line-items--editor" data-testid="line-item-editor">
      <h3 className="line-items__caption" id={captionId}>
        {title}
      </h3>
      <div className="line-items__scroll">
        <table className="line-items__table" aria-labelledby={captionId}>
          <thead>
            <tr>
              <th className="line-items__col-serial">
                <span
                  className="line-items__serial-title"
                  title={t("recordUi.lineItems.serialNumber")}
                >
                  {t("recordUi.lineItems.serialNumber")}
                </span>
              </th>
              <th className="line-items__col-product">
                <span className="line-items__required">
                  {textOf("Product_Name", "records.print.productName")}
                </span>
              </th>
              <th className="line-items__num">{textOf("Quantity", "records.print.quantity")}</th>
              <th className="line-items__num">
                {textOf("List_Price", "records.print.listPrice")} {unit}
              </th>
              <th className="line-items__num">
                {textOf("Total", "records.convert.amount")} {unit}
              </th>
              <th className="line-items__num">
                {textOf("Discount", "records.print.discount")} {unit}
              </th>
              <th className="line-items__num">
                {textOf("Tax", "records.print.tax")} {unit}
              </th>
              <th className="line-items__num">
                {textOf("Net_Total", "records.print.total")} {unit}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const computed = computedByKey.get(row.key);
              return (
                <tr
                  key={row.key}
                  data-line-row={index}
                  onDragOver={(event) => {
                    if (disabled || dragged.current === null) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }}
                  onDrop={(event) => {
                    if (disabled || dragged.current === null) return;
                    event.preventDefault();
                    const from = rows.findIndex(({ key }) => key === dragged.current);
                    dragged.current = null;
                    move(from, index);
                  }}
                >
                  <td className="line-items__col-serial">
                    <div className="line-items__serial">
                      <div className="line-items__reorder-controls">
                        <span
                          className="line-items__handle"
                          draggable={!disabled}
                          aria-hidden="true"
                          onDragStart={(event) => {
                            dragged.current = row.key;
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", row.key);
                          }}
                          onDragEnd={() => {
                            dragged.current = null;
                          }}
                        >
                          <GripVertical aria-hidden />
                        </span>
                        <MenuTrigger>
                          <Button
                            variant="icon"
                            size="compact"
                            className="line-items__row-menu"
                            aria-label={t("recordUi.lineItems.rowActions", { n: index + 1 })}
                            isDisabled={disabled}
                          >
                            <Icons.ellipsis aria-hidden />
                          </Button>
                          <Menu
                            aria-label={t("recordUi.lineItems.rowActions", { n: index + 1 })}
                            placement="bottom start"
                          >
                            <MenuItem
                              isDisabled={index === 0}
                              onAction={() => move(index, index - 1)}
                            >
                              {t("recordUi.lineItems.moveUp", { n: index + 1 })}
                            </MenuItem>
                            <MenuItem
                              isDisabled={index === rows.length - 1}
                              onAction={() => move(index, index + 1)}
                            >
                              {t("recordUi.lineItems.moveDown", { n: index + 1 })}
                            </MenuItem>
                            <MenuItem
                              variant="danger"
                              onAction={() => {
                                focusAfterDelete.current = index;
                                onRowsChange(rows.filter((_, i) => i !== index));
                              }}
                            >
                              {t("recordUi.lineItems.deleteRow", { n: index + 1 })}
                            </MenuItem>
                          </Menu>
                        </MenuTrigger>
                      </div>
                      <span>{index + 1}</span>
                    </div>
                  </td>
                  <td className="line-items__col-product">
                    <ProductPicker
                      label={rowLabel("records.print.productName", index, "Product_Name")}
                      value={row.product}
                      disabled={disabled}
                      invalid={Boolean(rowError(index, "Product_Name"))}
                      onSearchText={(productSearch) => patch(index, { productSearch })}
                      onPick={(product) => {
                        const defaults = productLineDefaults(
                          product,
                          { Quantity: parseNumber(row.quantity, format) ?? undefined },
                          taxes,
                        );
                        patch(index, {
                          product: defaults.Product_Name,
                          productSearch: undefined,
                          description: defaults.Description ?? "",
                          listPrice: numberText(defaults.List_Price, format),
                          quantity: numberText(defaults.Quantity, format),
                          // Before the list is known the product's own names stand; the rates follow.
                          taxes:
                            taxesState === "ready"
                              ? (defaults.Line_Tax ?? []).map((tax) => tax.name)
                              : product.Taxable === true
                                ? [...(product.Tax ?? [])]
                                : [],
                          rates: undefined,
                          priceBook: null,
                          rule: null,
                          productRule: null,
                        });
                      }}
                    />
                    <textarea
                      className="line-items__input line-items__description"
                      rows={2}
                      maxLength={2000}
                      aria-label={rowLabel("recordUi.lineItems.description", index)}
                      placeholder={t("recordUi.lineItems.description")}
                      disabled={disabled}
                      value={row.description}
                      onChange={(event) => patch(index, { description: event.target.value })}
                    />
                    {row.productRule && <ProductRuleName rule={row.productRule} />}
                    {rowError(index, "Product_Name") && (
                      <p className="line-items__error" role="alert">
                        {rowError(index, "Product_Name")}
                      </p>
                    )}
                  </td>
                  <td className="line-items__num line-items__quantity">
                    <input
                      type="text"
                      inputMode="decimal"
                      className="line-items__input line-items__input--num"
                      aria-label={rowLabel("records.print.quantity", index, "Quantity")}
                      aria-invalid={Boolean(rowError(index, "Quantity")) || undefined}
                      disabled={disabled}
                      value={row.quantity}
                      onChange={(event) => {
                        const quantity = event.target.value;
                        patch(index, { quantity });
                        if (row.priceBook && row.product)
                          void reprice(row.key, row.product.id, row.priceBook.id, quantity);
                      }}
                    />
                    {rowError(index, "Quantity") && (
                      <p className="line-items__error" role="alert">
                        {rowError(index, "Quantity")}
                      </p>
                    )}
                  </td>
                  <td className="line-items__num line-items__price">
                    <input
                      type="text"
                      inputMode="decimal"
                      className="line-items__input line-items__input--num"
                      aria-label={rowLabel("records.print.listPrice", index, "List_Price")}
                      aria-invalid={Boolean(rowError(index, "List_Price")) || undefined}
                      disabled={disabled}
                      readOnly={ruleLocks(row, "List_Price", format)}
                      title={ruleNote(row, "List_Price")}
                      value={row.listPrice}
                      onChange={(event) =>
                        patch(index, { listPrice: event.target.value, priceBook: null })
                      }
                    />
                    {row.product && mayUseBooks && !ruleLocks(row, "List_Price", format) ? (
                      <PriceBookPicker
                        label={rowLabel("commerce.priceBooks.choose", index)}
                        quantity={parseNumber(row.quantity, format) || 1}
                        disabled={disabled}
                        load={() => booksOf(row.product?.id ?? "")}
                        onPick={(book, price) =>
                          patch(index, {
                            listPrice: numberText(price, format),
                            priceBook: { module: "Price_Books", id: book.id, name: book.name },
                          })
                        }
                      />
                    ) : null}
                    {row.rule?.field === "List_Price" && <RuleName rule={row.rule} />}
                    {row.priceBook ? (
                      <p className="line-items__menu-note">{row.priceBook.name}</p>
                    ) : null}
                    {rowError(index, "Price_Book_Name") && (
                      <p className="line-items__error" role="alert">
                        {rowError(index, "Price_Book_Name")}
                      </p>
                    )}
                    {rowError(index, "List_Price") && (
                      <p className="line-items__error" role="alert">
                        {rowError(index, "List_Price")}
                      </p>
                    )}
                  </td>
                  <td className="line-items__num line-items__calc">
                    <span className="line-items__amount">
                      {formatMoney(computed?.Total ?? null, format)}
                    </span>
                  </td>
                  <td className="line-items__num">
                    <DiscountPopup
                      label={rowLabel("records.print.discount", index, "Discount")}
                      mode={row.discountMode}
                      value={row.discountValue}
                      amount={computed?.Discount ?? null}
                      disabled={disabled || ruleLocks(row, "Discount", format)}
                      onChange={(next) =>
                        patch(index, { discountMode: next.mode, discountValue: next.value })
                      }
                    />
                    {row.rule?.field === "Discount" && <RuleName rule={row.rule} />}
                    {(rowError(index, "Discount") || rowError(index, "Discount_Percentage")) && (
                      <p className="line-items__error" role="alert">
                        {rowError(index, "Discount") ?? rowError(index, "Discount_Percentage")}
                      </p>
                    )}
                  </td>
                  <td className="line-items__num">
                    <TaxPopup
                      label={rowLabel("records.print.tax", index, "Tax")}
                      selected={row.taxes}
                      taxes={taxes}
                      state={taxesState}
                      rates={row.rates}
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
                    <span className="line-items__amount">
                      {formatMoney(computed?.Net_Total ?? null, format)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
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
        {t("recordUi.lineItems.addRow")}
      </button>
      {module && (
        <AddGuided
          module={module}
          room={MAX_LINE_ITEMS - filled.length}
          disabled={disabled}
          onAdd={(products) =>
            onRowsChange([
              ...filled,
              ...products.map(({ id, name, unitPrice, description, taxes: names }) => ({
                ...emptyRow(),
                product: { module: "Products", id, name },
                description: description ?? "",
                quantity: numberText(1, format),
                listPrice: numberText(unitPrice ?? 0, format),
                taxes: [...names],
              })),
            ])
          }
        />
      )}
      {taxesState === "failed" && (
        <p className="line-items__error" role="alert">
          {t("recordUi.lineItems.taxesFailed")}{" "}
          <button type="button" className="line-items__retry" onClick={onReloadTaxes}>
            {t("common.actions.retry")}
          </button>
        </p>
      )}
      <dl className="line-items__totals" aria-label={t("recordUi.lineItems.totals")}>
        <div>
          <dt>
            {textOf("Sub_Total", "records.print.subTotal")} {unit}
          </dt>
          <dd data-total="sub">
            <span className="line-items__amount">{formatMoney(subTotal, format)}</span>
          </dd>
        </div>
        {discountFirst ? [discountRow, taxRow] : [taxRow, discountRow]}
        <div>
          <dt>
            {textOf("Adjustment", "records.print.adjustment")} {unit}
          </dt>
          <dd>
            <input
              type="text"
              inputMode="decimal"
              className="line-items__input line-items__input--num"
              aria-label={textOf("Adjustment", "records.print.adjustment")}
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
            {textOf("Grand_Total", "recordUi.lineItems.productTotal")} {unit}
          </dt>
          <dd data-total="grand">
            <span className="line-items__amount">
              {formatMoney(totals?.Grand_Total ?? null, format)}
            </span>
          </dd>
        </div>
      </dl>
      <div className="line-items__order-total">
        {t("recordUi.lineItems.orderTotal")}
        <strong data-total="order">
          {totals
            ? `${currency} ${totals.Grand_Total === 0 ? "0" : formatMoney(totals.Grand_Total, format)}`
            : ""}
        </strong>
      </div>
    </div>
  );
}
