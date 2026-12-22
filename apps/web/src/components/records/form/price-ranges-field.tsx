"use client";

import { isAppError, type ValidationError } from "@crm/core/errors";
import type { FieldValue } from "@crm/core/records";
import { checkedPriceRanges } from "@crm/core/records/price-books";
import { useState } from "react";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { UiLanguage } from "@/i18n/resolve-language";
import { localizedFieldErrors } from "@/lib/api/error-language";
import { useFormat } from "@/lib/format-context";
import { newRowKey, numberText, parseNumber } from "../line-items";
import "../line-items/line-items.css";

const COLUMNS = [
  ["From_Range", "commerce.priceBooks.from"],
  ["To_Range", "commerce.priceBooks.to"],
  ["Discount", "commerce.priceBooks.discount"],
] as const satisfies readonly (readonly [string, MessageKey])[];
type Column = (typeof COLUMNS)[number][0];
/** One row; the numbers stay text while they are typed. */
type RangeRow = { key: string; id?: string } & Record<Column, string>;

/** The service's own check, run before saving, with its messages in the interface language. */
export function priceRangeErrors(value: unknown, language: UiLanguage): Record<string, string> {
  try {
    checkedPriceRanges(value);
    return {};
  } catch (error) {
    if (!isAppError(error) || error.code !== "validation") throw error;
    const messages = localizedFieldErrors(error as ValidationError, language);
    return Object.fromEntries(
      Object.entries(messages).map(([field, texts]) => [field, texts.join(" ")]),
    );
  }
}

/** Quantity ranges of a price book: From, To and the discount of that range. */
export function PriceRangesField({
  field,
  title,
  value,
  disabled,
  errors,
  onChange,
}: {
  field: string;
  title: string;
  value: unknown;
  disabled?: boolean;
  errors: Readonly<Record<string, string>>;
  onChange: (value: FieldValue) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const empty = (): RangeRow => ({ key: newRowKey(), From_Range: "", To_Range: "", Discount: "" });
  const [rows, setRows] = useState<RangeRow[]>(() => {
    const stored = (Array.isArray(value) ? value : []) as readonly Record<string, unknown>[];
    if (!stored.length) return [empty()];
    return stored.map((row) => ({
      key: newRowKey(),
      ...(typeof row.id === "string" ? { id: row.id } : {}),
      From_Range: numberText(row.From_Range as number | null, format),
      To_Range: numberText(row.To_Range as number | null, format),
      Discount: numberText(row.Discount as number | null, format),
    }));
  });
  const write = (next: RangeRow[]) => {
    setRows(next);
    onChange(
      next.map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        From_Range: parseNumber(row.From_Range, format),
        To_Range: parseNumber(row.To_Range, format),
        Discount: parseNumber(row.Discount, format),
      })),
    );
  };
  return (
    <div className="line-items">
      <table className="line-items__table" aria-label={title}>
        <thead>
          <tr>
            {COLUMNS.map(([column, key]) => (
              <th key={column}>{t(key)}</th>
            ))}
            <th className="line-items__col-actions" aria-hidden />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.key}>
              {COLUMNS.map(([column, key]) => {
                const message = errors[`${field}[${index}].${column}`];
                return (
                  <td key={column}>
                    <input
                      type="text"
                      inputMode="decimal"
                      className="line-items__input"
                      aria-label={t("commerce.priceBooks.rowField", {
                        field: t(key),
                        n: index + 1,
                      })}
                      aria-invalid={Boolean(message) || undefined}
                      disabled={disabled}
                      value={row[column]}
                      onChange={(event) =>
                        write(
                          rows.map((item) =>
                            item.key === row.key ? { ...item, [column]: event.target.value } : item,
                          ),
                        )
                      }
                    />
                    {message ? (
                      <p className="line-items__error" role="alert">
                        {message}
                      </p>
                    ) : null}
                  </td>
                );
              })}
              <td className="line-items__col-actions">
                {index > 0 ? (
                  <button
                    type="button"
                    className="line-items__delete"
                    aria-label={t("commerce.priceBooks.removeRange", { n: index + 1 })}
                    disabled={disabled}
                    onClick={() => write(rows.filter((item) => item.key !== row.key))}
                  >
                    <Icons.close aria-hidden className="line-items__delete-icon" />
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {errors[field] ? (
        <p className="line-items__error" role="alert">
          {errors[field]}
        </p>
      ) : null}
      <button
        type="button"
        className="line-items__add"
        disabled={disabled}
        onClick={() => write([...rows, empty()])}
      >
        <Icons.plus aria-hidden className="line-items__add-icon" />
        {t("commerce.priceBooks.add")}
      </button>
    </div>
  );
}
