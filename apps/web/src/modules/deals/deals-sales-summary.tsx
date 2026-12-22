"use client";

import type { RecordData } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";

const wholeNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;

export function DealsSalesSummary({ record }: { record: RecordData }) {
  const t = useUiTranslations();
  const none = t("records.salesSummary.none");
  const days = (value: unknown) => {
    const count = wholeNumber(value);
    return count === null ? none : t("records.salesSummary.days", { count });
  };
  return (
    <div
      data-deals-sales-summary
      className="flex flex-col gap-2 px-(--size-record-rail-text-inset) pb-2"
    >
      <h3 className="text-sm font-semibold text-text-muted">{t("records.chrome.salesSummary")}</h3>
      <div className="flex flex-col gap-1 text-md text-text">
        <p>
          {t("records.salesSummary.leadConversionTime", {
            value: wholeNumber(record.fields.Lead_Conversion_Time) ?? none,
          })}
        </p>
        <p>
          {t("records.salesSummary.salesCycleDuration", {
            value: days(record.fields.Sales_Cycle_Duration),
          })}
        </p>
        <p>
          {t("records.salesSummary.overallSalesDuration", {
            value: days(record.fields.Overall_Sales_Duration),
          })}
        </p>
      </div>
    </div>
  );
}
