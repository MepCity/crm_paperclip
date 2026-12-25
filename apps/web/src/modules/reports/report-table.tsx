"use client";

import type { ReportSort } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import { recordCountModule } from "@crm/core/definitions/report-relations";
import { formatNumber } from "@crm/core/format";
import { type ReactNode, useMemo } from "react";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "./port";
import { createReportPresenter, matrixLayout, reportLines } from "./present";
import { countToShow, reportRowCount } from "./report-count";
import { MatrixTable } from "./report-matrix";

export function useReportPresenter(result: ReportResult) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  return useMemo(
    () => createReportPresenter(result, t, display, format),
    [result, t, display, format],
  );
}

/**
 * Summaries stand below the column they add up. A summary of a field that is no column gets an
 * column of its own.
 */
function tableColumns(result: ReportResult) {
  const { columns } = result;
  const shown = new Set(columns.map((column) => column.field?.apiName));
  const missing = new Map(
    result.aggregates
      .filter((item) => !shown.has(item.field.apiName))
      .map(({ field }) => [field.apiName, field]),
  );
  const extra = [...missing.values()].map((field) => ({ label: field.apiName, field }));
  return {
    columns,
    extra,
    summariesAt: [...columns, ...extra].map((column) =>
      result.aggregates.flatMap((item, index) =>
        item.field.apiName === column.field?.apiName ? [index] : [],
      ),
    ),
  };
}

function SortMenu({
  name,
  field,
  sort,
  onSort,
}: {
  name: string;
  field: string;
  sort: ReportSort | null;
  onSort: (sort: ReportSort) => void;
}) {
  const t = useUiTranslations();
  const label = t("reports.builder.sortColumn", { name });
  const active = sort?.field === field ? sort.direction : null;
  return (
    <MenuTrigger>
      <Button variant="icon" aria-label={label} className="px-1">
        {active === "asc" ? (
          <Icons.columnSortAsc className="size-4" aria-hidden />
        ) : active === "desc" ? (
          <Icons.columnSortDesc className="size-4" aria-hidden />
        ) : (
          <Icons.chevronDown className="size-4" aria-hidden />
        )}
      </Button>
      <Menu width="create" aria-label={label}>
        {(["asc", "desc"] as const).map((direction) => (
          <MenuItem key={direction} onAction={() => onSort({ field, direction })}>
            {t(`reports.builder.${direction}`)}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

/** Notes, groups with their summaries, rows and the grand total of one result. */
export function ReportTable({
  result,
  details = true,
  subtotals = true,
  grandTotal = true,
  wrap = true,
  sort,
  onSort,
  rowHref,
  countPrimary = false,
}: {
  result: ReportResult;
  details?: boolean;
  subtotals?: boolean;
  grandTotal?: boolean;
  /** Long texts continue on the next line. */
  wrap?: boolean;
  /** The order the rows stand in, for the arrows of the headings. */
  sort?: ReportSort | null;
  /** With it every column heading offers to order the rows. */
  onSort?: (sort: ReportSort) => void;
  /** Turns the first cell of a row into a link to its record. */
  rowHref?: (id: string) => string;
  /** Dashboard record views keep the count of the component they came from. */
  countPrimary?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useReportPresenter(result);
  const { columns, extra, summariesAt } = useMemo(() => tableColumns(result), [result]);
  const levels = result.groups.length ? result.grouping : [];
  const lines = useMemo(
    () => reportLines(result, details, subtotals && result.aggregates.length > 0),
    [result, details, subtotals],
  );
  const matrix = useMemo(() => matrixLayout(result, subtotals), [result, subtotals]);
  const countRows = countPrimary ? countToShow : reportRowCount;
  const count = (value: number) => formatNumber(value, format);
  const untracked = result.columns
    .filter((column) => !column.field)
    .map(presenter.columnLabel)
    .join(", ");
  const amounts = (indexes: readonly number[], values: readonly (number | null)[]) =>
    indexes.map((index) => {
      const item = result.aggregates[index] as (typeof result.aggregates)[number];
      return (
        <span key={item.function} className="block whitespace-nowrap">
          {!recordCountModule(item.field.apiName) && (
            <span className="font-normal text-text-muted">
              {item.function === "unique"
                ? presenter.aggregateLabel(item)
                : t(`reports.function.${item.function}`)}
              :{" "}
            </span>
          )}
          {presenter.aggregateValue(item, values[index] ?? null) || EMPTY_FIELD_DISPLAY}
        </span>
      );
    });
  /** The label goes where no amount stands, and to the first column when all hold one. */
  const totalCells = (label: string, values: readonly (number | null)[], free: number) => [
    ...(free ? [cellOf("label", label, "text-left", free)] : []),
    ...summariesAt.map((indexes, index) =>
      cellOf(
        String(index),
        <>
          {!free && index === 0 && <span className="block text-left">{label}</span>}
          {amounts(indexes, values)}
        </>,
        "text-right",
      ),
    ),
  ];
  const cellOf = (key: string, content: ReactNode, align: string, span = 1) => (
    <td
      key={key}
      colSpan={span}
      className={`border-r border-border px-3 py-2 last:border-r-0 ${align}`}
    >
      {content}
    </td>
  );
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
      <div
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide report scrolls with the keyboard
        tabIndex={0}
        className={`max-h-[calc(100dvh-14rem)] overflow-auto border border-border bg-surface ${
          wrap ? "" : "whitespace-nowrap"
        }`}
      >
        {matrix ? (
          <MatrixTable
            result={result}
            layout={matrix}
            presenter={presenter}
            grandTotal={grandTotal}
          />
        ) : (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-bg">
                {levels.map((grouping) => (
                  <th
                    key={`group ${grouping.field.apiName}`}
                    scope="col"
                    className="border-r border-border px-3 py-2 font-semibold"
                  >
                    {presenter.groupingLabel(grouping)}
                  </th>
                ))}
                {[...columns, ...extra].map((column) => (
                  <th
                    key={column.field?.apiName ?? column.label}
                    scope="col"
                    className={`border-r border-border px-3 py-2 font-semibold last:border-r-0 ${
                      !column.field || isReportNumber(column.field) ? "text-right" : ""
                    }`}
                    aria-sort={
                      sort && column.field?.apiName === sort.field
                        ? sort.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    {onSort && column.field && !recordCountModule(column.field.apiName) ? (
                      <span className="flex items-center justify-between gap-1">
                        {presenter.columnLabel(column)}
                        <SortMenu
                          name={presenter.columnLabel(column)}
                          field={column.field.apiName}
                          sort={sort ?? null}
                          onSort={onSort}
                        />
                      </span>
                    ) : (
                      presenter.columnLabel(column)
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr
                  key={
                    line.type === "row"
                      ? `row ${line.index}`
                      : `subtotal ${line.level} ${line.node.start}`
                  }
                  className={`border-b border-border ${
                    line.type === "subtotal" ? "bg-surface-secondary/50 font-semibold" : ""
                  }`}
                >
                  {line.opens.map(({ level, grouping, node, span }) => (
                    <th
                      key={`group ${level}`}
                      scope="rowgroup"
                      rowSpan={span}
                      className="border-r border-border bg-surface px-3 py-3 align-top font-semibold"
                    >
                      {presenter.groupLabel(grouping, node)}{" "}
                      {t("reports.groupCount", { count: count(countRows(node)) })}
                    </th>
                  ))}
                  {line.type === "subtotal"
                    ? totalCells(
                        // Without rows above it the line is the group itself.
                        line.opens.some(({ level }) => level === line.level)
                          ? ""
                          : t("reports.subtotal"),
                        line.node.aggregates,
                        levels.length - line.level - 1,
                      )
                    : [
                        ...line.row.values.map((value, index) => {
                          const field = columns[index]?.field ?? null;
                          const text =
                            presenter.cell(field, value, line.row.currencies?.[index]) ||
                            EMPTY_FIELD_DISPLAY;
                          return cellOf(
                            String(index),
                            rowHref && index === 0 ? (
                              <Link href={rowHref(line.row.id)}>{text}</Link>
                            ) : (
                              text
                            ),
                            !field || isReportNumber(field) ? "text-right" : "",
                          );
                        }),
                        ...extra.map(({ label }) => {
                          const value = line.row.uniqueRecords?.[label];
                          return cellOf(label, value == null ? null : count(value), "text-right");
                        }),
                      ]}
                </tr>
              ))}
            </tbody>
            {grandTotal && countRows(result) > 0 && (
              <tfoot className="sticky bottom-0 bg-bg font-semibold">
                <tr>
                  {totalCells(
                    `${t("reports.grandTotal")} ${t("reports.groupCount", { count: count(countRows(result)) })}`,
                    result.totals,
                    levels.length,
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        )}
        {countRows(result) === 0 && (
          <p className="py-12 text-center text-text-muted">{t("modules.reports.noDataFound")}</p>
        )}
      </div>
      {details && !matrix && !result.preview && result.rows.length < result.rowCount && (
        <p className="px-3 py-3 text-text-muted">
          {t(result.primaryCount === undefined ? "reports.rowsCut" : "reports.joinedRowsCut", {
            shown: count(result.rows.length),
            count: count(countRows(result)),
          })}
        </p>
      )}
    </div>
  );
}
