"use client";

import type { AdsSummary } from "@crm/core/ads";
import { type FormatOptions, formatNumber } from "@crm/core/format";
import { useMemo, useRef, useState } from "react";
import { DateField } from "@/components/records/form/field-input";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { isCalendarDate } from "@/lib/records/calendar-date";
import type { TextReport, TextReportPort } from "@/modules/reports/port";
import { ReportDetailScreen } from "@/modules/reports/report-detail-screen";
import { fetchAdsSummary } from "./api";

export const ADS_SUMMARY_REPORT_ID = "ads-summary";

export interface AdsSummaryRange {
  from?: string;
  to?: string;
}

/** An entry that is not a full day yet stays visible and is not sent. */
const isDay = (value: string) => value === "" || isCalendarDate(value);

type Translate = (key: MessageKey) => string;

/** Turns the aggregated summary into the generic report table (one row per keyword bucket + total). */
export function summaryToReport(
  summary: AdsSummary,
  t: Translate,
  format: FormatOptions,
  now = new Date(),
): TextReport {
  const amount = (value: number) =>
    formatNumber(value, { ...format, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = summary.rows.map((row) => [
    [
      row.campaignName ?? t("modules.adsSummary.noCampaign"),
      row.adGroupName ?? t("modules.adsSummary.noGroup"),
      row.keywordName ?? t("modules.adsSummary.noKeyword"),
    ].join(" › "),
    String(row.leads),
    String(row.contacts),
    String(row.deals),
    amount(row.dealAmount),
  ]);
  if (rows.length > 0)
    rows.push([
      t("modules.adsSummary.grandTotal"),
      String(summary.totals.leads),
      String(summary.totals.contacts),
      String(summary.totals.deals),
      amount(summary.totals.dealAmount),
    ]);
  return {
    id: ADS_SUMMARY_REPORT_ID,
    name: t("modules.adsSummary.title"),
    headings: [
      t("modules.adsSummary.columns.path"),
      t("modules.adsSummary.columns.leads"),
      t("modules.adsSummary.columns.contacts"),
      t("modules.adsSummary.columns.deals"),
      t("modules.adsSummary.columns.dealAmount"),
    ],
    rows,
    updatedAt: now.toISOString(),
  };
}

export function AdsSummaryReportScreen({
  orgSlug,
  load,
}: {
  orgSlug: string;
  load?: (range: AdsSummaryRange) => Promise<AdsSummary>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState<AdsSummaryRange>({});
  const [empty, setEmpty] = useState(false);
  // Latest loader and translator without re-creating the port on every render.
  const deps = useRef({ orgSlug, load, t, format });
  deps.current = { orgSlug, load, t, format };

  // A new port only per applied range: that is what makes the report screen reload.
  const port = useMemo<TextReportPort>(
    () => ({
      async getReport() {
        const current = deps.current;
        const summary = await (current.load
          ? current.load(applied)
          : fetchAdsSummary(current.orgSlug, applied));
        setEmpty(summary.rows.length === 0);
        return summaryToReport(summary, current.t, current.format);
      },
    }),
    [applied],
  );

  const toolbar = (
    <form
      className="flex items-end gap-3"
      data-testid="ads-summary-filter"
      onSubmit={(event) => {
        event.preventDefault();
        setApplied({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
      }}
    >
      {(
        [
          ["from", from, setFrom],
          ["to", to, setTo],
        ] as const
      ).map(([end, day, setDay]) => (
        <DateField
          key={end}
          name={end}
          label={t(`modules.adsSummary.${end}`)}
          value={day}
          isInvalid={!isDay(day)}
          onModelChange={(value) => setDay(value ?? "")}
        />
      ))}
      <Button
        variant="secondary"
        type="submit"
        isDisabled={!isDay(from) || !isDay(to)}
        data-testid="ads-summary-apply"
      >
        {t("modules.adsSummary.apply")}
      </Button>
      <button
        type="button"
        className="px-1 text-primary-hover"
        onClick={() => {
          setFrom("");
          setTo("");
          setApplied({});
        }}
      >
        {t("modules.adsSummary.clear")}
      </button>
    </form>
  );

  return (
    <div data-testid="ads-summary-report">
      <ReportDetailScreen
        orgSlug={orgSlug}
        reportId={ADS_SUMMARY_REPORT_ID}
        port={port}
        toolbar={toolbar}
      />
      {empty ? (
        <p className="px-3 py-6 text-sm text-text-muted" data-testid="ads-summary-empty">
          {t("modules.adsSummary.empty")}
        </p>
      ) : null}
    </div>
  );
}
