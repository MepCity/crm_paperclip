"use client";

import { isReportNumber } from "@crm/core/definitions/report-fields";
import { formatNumber } from "@crm/core/format";
import { useMemo } from "react";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "./port";
import { createReportPresenter, reportLines } from "./present";

export function useReportPresenter(result: ReportResult) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  return useMemo(
    () => createReportPresenter(result, t, display, format),
    [result, t, display, format],
  );
}

/** Notes, groups with their summaries, rows and the grand total of one result. */
export function ReportTable({
  result,
  details = true,
  rowHref,
}: {
  result: ReportResult;
  details?: boolean;
  /** Turns the first cell of a row into a link to its record. */
  rowHref?: (id: string) => string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useReportPresenter(result);
  const lines = useMemo(() => reportLines(result, details), [result, details]);
  const count = (value: number) => formatNumber(value, format);
  const untracked = result.columns
    .filter((column) => !column.field)
    .map(presenter.columnLabel)
    .join(", ");
  const summaries = (values: readonly (number | null)[]) =>
    result.aggregates.map((item, index) => (
      <span key={`${item.function} ${item.field.apiName}`} className="ml-6 whitespace-nowrap">
        <span className="text-text-muted">{presenter.aggregateLabel(item)}: </span>
        {presenter.aggregateValue(item, values[index] ?? null) || EMPTY_FIELD_DISPLAY}
      </span>
    ));
  return (
    <div>
      {(result.notes.length > 0 || result.currency) && (
        <ul className="space-y-1 px-3 pb-3 text-sm text-text-muted">
          {result.notes.map((note) => (
            <li key={note}>{t(`reports.notes.${note}`, { names: untracked })}</li>
          ))}
          {result.currency && <li>{t("reports.currency", { code: result.currency })}</li>}
        </ul>
      )}
      <div className="overflow-x-auto border border-border bg-surface">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-bg">
              {result.columns.map((column) => (
                <th
                  key={column.field?.apiName ?? column.label}
                  scope="col"
                  className={`border-r border-border px-3 py-2 font-semibold last:border-r-0 ${
                    !column.field || isReportNumber(column.field) ? "text-right" : ""
                  }`}
                >
                  {presenter.columnLabel(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) =>
              line.type === "group" ? (
                <tr
                  key={`group ${line.level} ${line.node.start}`}
                  className="border-b border-border bg-surface-secondary/50"
                >
                  <th
                    scope="rowgroup"
                    colSpan={result.columns.length}
                    className="py-2 pr-3 font-semibold"
                    style={{ paddingLeft: `${0.75 + line.level * 1.5}rem` }}
                  >
                    <span className="font-normal text-text-muted">
                      {presenter.groupingLabel(line.grouping)}:{" "}
                    </span>
                    {presenter.groupLabel(line.grouping, line.node)}{" "}
                    {t("reports.groupCount", { count: count(line.node.count) })}
                    {summaries(line.node.aggregates)}
                  </th>
                </tr>
              ) : (
                <tr key={line.row.id} className="border-b border-border">
                  {line.row.values.map((value, index) => {
                    const field = result.columns[index]?.field ?? null;
                    return (
                      <td
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed column order
                        key={index}
                        className={`border-r border-border px-3 py-3 last:border-r-0 ${
                          !field || isReportNumber(field) ? "text-right" : ""
                        }`}
                      >
                        {rowHref && index === 0 ? (
                          <Link href={rowHref(line.row.id)}>
                            {presenter.cell(field, value) || EMPTY_FIELD_DISPLAY}
                          </Link>
                        ) : (
                          presenter.cell(field, value) || EMPTY_FIELD_DISPLAY
                        )}
                      </td>
                    );
                  })}
                </tr>
              ),
            )}
          </tbody>
          {result.rowCount > 0 && (
            <tfoot>
              <tr className="bg-bg font-semibold">
                <td colSpan={result.columns.length} className="px-3 py-3">
                  {t("reports.total")} — {t("reports.records", { count: count(result.rowCount) })}
                  {summaries(result.totals)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
        {result.rowCount === 0 && (
          <p className="py-12 text-center text-text-muted">{t("modules.reports.noDataFound")}</p>
        )}
      </div>
      {details && result.rows.length < result.rowCount && (
        <p className="px-3 py-3 text-text-muted">
          {t("reports.rowsCut", {
            shown: count(result.rows.length),
            count: count(result.rowCount),
          })}
        </p>
      )}
    </div>
  );
}
