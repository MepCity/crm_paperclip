"use client";

import { formatNumber } from "@crm/core/format";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "./port";
import type { MatrixLayout, MatrixLine, ReportPresenter } from "./present";
import { reportRowCount, showsJoinedRows } from "./report-count";

const cell = "border-r border-border px-3 py-2 last:border-r-0";

/** Row groups below each other, column groups side by side, and their totals in both directions. */
export function MatrixTable({
  result,
  layout,
  presenter,
  grandTotal,
}: {
  result: ReportResult;
  layout: MatrixLayout;
  presenter: ReportPresenter;
  grandTotal: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const { rowLevels, columnLevels, headings, columns } = layout;
  const lead = Math.max(1, rowLevels.length);
  const measures = [
    t(showsJoinedRows(result) ? "reports.rowCount" : "reports.recordCount"),
    ...result.aggregates.map(presenter.aggregateLabel),
  ];
  const figures = (item: MatrixLine["total"] | null, key: string) =>
    measures.map((measure, index) => (
      <td key={`${key} ${measure}`} className={`${cell} text-right`}>
        {index === 0
          ? formatNumber(reportRowCount(item), format)
          : presenter.aggregateValue(
              result.aggregates[index - 1] as (typeof result.aggregates)[number],
              item
                ? (item.aggregates[index - 1] ?? null)
                : result.aggregates[index - 1]?.function === "unique"
                  ? 0
                  : null,
            ) || EMPTY_FIELD_DISPLAY}
      </td>
    ));
  const values = (line: MatrixLine) => (
    <>
      {line.cells.map((item, index) => figures(item, columns[index] ?? ""))}
      {grandTotal && figures(line.total, "total")}
    </>
  );
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        {columnLevels.map((grouping, level) => (
          <tr key={grouping.field.apiName} className="border-b border-border bg-bg">
            <th scope="row" colSpan={lead} className={`${cell} font-semibold`}>
              {presenter.groupingLabel(grouping)}
            </th>
            {headings[level]?.map(({ node, span: width, path }) => (
              <th
                key={path}
                scope="colgroup"
                colSpan={width * measures.length}
                className={`${cell} text-center font-semibold`}
              >
                {presenter.groupLabel(grouping, node)}
              </th>
            ))}
            {grandTotal && level === 0 && (
              <th
                scope="colgroup"
                rowSpan={columnLevels.length}
                colSpan={measures.length}
                className={`${cell} text-center font-semibold`}
              >
                {t("reports.grandTotal")}
              </th>
            )}
          </tr>
        ))}
        <tr className="border-b border-border bg-bg">
          {rowLevels.length ? (
            rowLevels.map((grouping) => (
              <th key={grouping.field.apiName} scope="col" className={`${cell} font-semibold`}>
                {presenter.groupingLabel(grouping)}
              </th>
            ))
          ) : (
            <td className={cell} />
          )}
          {[...columns, ...(grandTotal ? ["total"] : [])].flatMap((column) =>
            measures.map((measure) => (
              <th
                key={`${column} ${measure}`}
                scope="col"
                className={`${cell} text-right font-semibold`}
              >
                {measure}
              </th>
            )),
          )}
        </tr>
      </thead>
      <tbody>
        {layout.lines.map((line) => (
          <tr
            key={line.id}
            className={`border-b border-border ${
              line.subtotal === null ? "" : "bg-surface-secondary/50 font-semibold"
            }`}
          >
            {line.opens.map(({ level, grouping, node, span }) => (
              <th
                key={`group ${level}`}
                scope="rowgroup"
                rowSpan={span}
                className={`${cell} bg-surface font-semibold ${span > 1 ? "align-top" : ""}`}
              >
                {presenter.groupLabel(grouping, node)}
              </th>
            ))}
            {line.subtotal !== null && (
              <th scope="row" colSpan={rowLevels.length - line.subtotal - 1} className={cell}>
                {t("reports.subtotal")}
              </th>
            )}
            {values(line)}
          </tr>
        ))}
      </tbody>
      {(grandTotal || !rowLevels.length) && reportRowCount(result) > 0 && (
        <tfoot className="sticky bottom-0 bg-bg font-semibold">
          <tr>
            <th scope="row" colSpan={lead} className={cell}>
              {t("reports.grandTotal")}
            </th>
            {values(layout.total)}
          </tr>
        </tfoot>
      )}
    </table>
  );
}
