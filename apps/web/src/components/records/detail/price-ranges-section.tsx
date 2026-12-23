"use client";

import { formatNumberInput } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { PRICE_RANGES_FIELD, type PriceRange } from "@crm/core/records/price-books";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { DetailSection } from "./details-card";
import "../line-items/line-items.css";

function PriceRanges({ title, ranges }: { title: string; ranges: readonly PriceRange[] }) {
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  return (
    <div className="line-items line-items--readonly">
      <table
        className="line-items__table"
        aria-label={adapter.getLayoutSectionLabel("Price_Books", title)}
      >
        <thead>
          <tr>
            <th>{t("commerce.priceBooks.from")}</th>
            <th>{t("commerce.priceBooks.to")}</th>
            <th>{t("commerce.priceBooks.discount")}</th>
          </tr>
        </thead>
        <tbody>
          {ranges.map((range) => (
            <tr key={range.id ?? range.From_Range}>
              <td>{formatNumberInput(range.From_Range, format)}</td>
              <td>{formatNumberInput(range.To_Range, format)}</td>
              <td>{formatNumberInput(range.Discount, format)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Read-only ranges of a price book on its record page. */
export function priceRangesSection(record: RecordData, title: string): DetailSection {
  const value = record.fields[PRICE_RANGES_FIELD];
  const ranges = (Array.isArray(value) ? value : []) as unknown as readonly PriceRange[];
  return { title, fields: [], node: <PriceRanges title={title} ranges={ranges} /> };
}
