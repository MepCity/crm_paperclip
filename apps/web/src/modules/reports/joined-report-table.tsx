"use client";

import { formatNumber } from "@crm/core/format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { joinedDetailRow } from "./engine";
import type { JoinedReportGroup, JoinedReportResult, ReportResult } from "./port";
import { createReportPresenter, joinedBands } from "./present";

const CELL = "border-b border-r border-border px-3 py-2 align-top";
const STICKY = `${CELL} sticky left-0 z-10 text-left`;

export function JoinedReportTable({
  result,
  joined,
  details = true,
  subtotals = true,
  grandTotal = true,
  wrap = true,
  preview = false,
}: {
  result: ReportResult;
  joined: JoinedReportResult;
  details?: boolean;
  subtotals?: boolean;
  grandTotal?: boolean;
  wrap?: boolean;
  preview?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const presenter = createReportPresenter(result, t, display, format);
  const bands = joinedBands(joined.parts, presenter);
  const grouping = result.grouping[0];
  const forbidden = joined.parts.some((part) => part === null);
  const count = (value: number) => formatNumber(value, format);
  const totals = (group: JoinedReportGroup | null) =>
    bands.flatMap((band) => {
      const node = group?.parts[band.index];
      const values = group ? (node?.aggregates ?? []) : band.part.totals;
      return [
        ...band.summariesAt.map((indexes, index) => (
          <td key={`${band.index}:${band.columnKeys[index]}`} className={`${CELL} text-right`}>
            {indexes.map((index) => {
              const item = band.part.aggregates[index];
              const value = values[index];
              return item && value != null ? (
                <span
                  key={`${item.field.apiName}:${item.function}`}
                  className="block whitespace-nowrap"
                >
                  {indexes.length > 1 && (
                    <span className="font-normal">{band.presenter.aggregateLabel(item)} </span>
                  )}
                  {band.presenter.aggregateValue(item, value)}
                </span>
              ) : null;
            })}
          </td>
        )),
        <td key={`${band.index}:count`} className={`${CELL} text-right`}>
          {count(group ? (node?.count ?? 0) : band.part.rowCount)}
        </td>,
      ];
    });

  return (
    <div>
      {(forbidden || result.notes.length > 0) && (
        <ul className="space-y-1 px-3 pb-3 text-sm text-text-muted">
          {forbidden && <li>{t("common.accessDenied")}</li>}
          {result.notes.map((note) => (
            <li key={note}>{t(`reports.notes.${note}`, { names: "" })}</li>
          ))}
        </ul>
      )}
      <div
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide report scrolls with the keyboard
        tabIndex={0}
        className={`max-h-[calc(100dvh-14rem)] overflow-auto border border-border bg-surface ${wrap ? "" : "whitespace-nowrap"}`}
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <colgroup>
            <col />
          </colgroup>
          {bands.map((band) => (
            <colgroup key={band.index} span={band.columnKeys.length + 1} />
          ))}
          <thead className="bg-bg">
            <tr>
              <th rowSpan={2} scope="col" className={`${STICKY} min-w-40 bg-bg`}>
                {grouping ? presenter.groupingLabel(grouping) : t("reports.builder.rowGroups")}
              </th>
              {bands.map(({ index, columns, extra, label }) => (
                <th
                  key={index}
                  scope="colgroup"
                  colSpan={columns.length + extra.length + 1}
                  className={`${CELL} text-center`}
                >
                  {label}
                </th>
              ))}
            </tr>
            <tr>
              {bands.flatMap((band) => [
                ...[...band.columns, ...band.extra].map((column) => (
                  <th
                    key={`${band.index}:${column.field?.apiName ?? column.label}`}
                    scope="col"
                    className={`${CELL} min-w-32`}
                  >
                    {band.presenter.columnLabel(column)}
                  </th>
                )),
                <th
                  key={`${band.index}:count`}
                  scope="col"
                  className={`${CELL} whitespace-nowrap text-right`}
                >
                  {t("reports.rowCount")}
                </th>,
              ])}
            </tr>
          </thead>
          {joined.groups.map((group) => {
            const label = grouping ? presenter.groupLabel(grouping, group) : "";
            const shown = details ? group.shown : 0;
            return (
              <tbody key={JSON.stringify(group.key)}>
                {Array.from({ length: shown }, (_, index) => {
                  const rows = joinedDetailRow(group, joined.parts, index);
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a slot aligns independent report rows
                    <tr key={index}>
                      <td className={`${STICKY} bg-surface`}>{index === 0 ? label : null}</td>
                      {bands.flatMap((band) => {
                        const row = rows[band.index];
                        return [
                          ...band.columns.map(({ field, label }, col) => (
                            <td
                              key={`${band.index}:${field?.apiName ?? label}`}
                              className={CELL}
                              data-report-record-name={
                                (preview && band.presenter.isRecordName(field)) || undefined
                              }
                            >
                              {row &&
                                band.presenter.cell(
                                  field,
                                  row.values[col] ?? null,
                                  row.currencies?.[col],
                                )}
                            </td>
                          )),
                          ...band.extra.map(({ label }) => (
                            <td key={`${band.index}:${label}`} className={CELL}>
                              {row?.uniqueRecords?.[label] ? count(1) : null}
                            </td>
                          )),
                          <td key={`${band.index}:count`} className={CELL} />,
                        ];
                      })}
                    </tr>
                  );
                })}
                {(subtotals || !shown) && (
                  <tr className="bg-bg font-semibold">
                    <th scope="row" className={`${STICKY} bg-bg`}>
                      {!shown && label && <span className="block">{label}</span>}
                      {t("reports.subtotal")}
                    </th>
                    {totals(group)}
                  </tr>
                )}
              </tbody>
            );
          })}
          {grandTotal && bands.length > 0 && (
            <tfoot className="bg-bg font-semibold">
              <tr>
                <th scope="row" className={`${STICKY} bg-bg`}>
                  {t("reports.grandTotal")}
                </th>
                {totals(null)}
              </tr>
            </tfoot>
          )}
        </table>
        {!result.rowCount && (
          <p className="py-12 text-center text-text-muted">{t("modules.reports.noDataFound")}</p>
        )}
      </div>
      {details && !result.preview && joined.detailCount < result.rowCount && (
        <p className="px-3 py-3 text-text-muted">
          {t("reports.rowsCut", {
            shown: count(joined.detailCount),
            count: count(result.rowCount),
          })}
        </p>
      )}
    </div>
  );
}
