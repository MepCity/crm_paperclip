import type { ReportAggregateFunction } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import {
  type FormatOptions,
  formatCurrency,
  formatDate,
  formatNumberInput,
  wallClockAsUtc,
} from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { serializeCsv } from "@crm/core/transfer/csv";
import { serializeXlsx, XLSX_MIME, type XlsxCell, type XlsxRow } from "@crm/core/transfer/xlsx";
import { formatFieldValue } from "@/components/records/field-format";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { valueText } from "@/lib/records/value-text";
import type {
  ReportColumn,
  ReportGrouping,
  ReportGroupNode,
  ReportResult,
  ReportRow,
} from "./port";

export type ReportLine =
  | { type: "group"; level: number; grouping: ReportGrouping; node: ReportGroupNode }
  | { type: "row"; row: ReportRow };

/** Groups and rows from top to bottom, as the screen and the "as shown" exports list them. */
export function reportLines(result: ReportResult, details: boolean): ReportLine[] {
  const rows = (start: number, count: number): ReportLine[] =>
    details ? result.rows.slice(start, start + count).map((row) => ({ type: "row", row })) : [];
  const walk = (nodes: readonly ReportGroupNode[], level: number): ReportLine[] =>
    nodes.flatMap((node) => [
      { type: "group", level, grouping: result.grouping[level] as ReportGrouping, node } as const,
      ...(node.groups.length ? walk(node.groups, level + 1) : rows(node.start, node.count)),
    ]);
  return result.groups.length ? walk(result.groups, 0) : rows(0, result.rows.length);
}

/** Local wall time without a zone, for spreadsheet cells. */
function wallTime(value: string, timeZone: string): string | null {
  const time = Date.parse(value);
  return Number.isFinite(time)
    ? new Date(wallClockAsUtc(time, timeZone)).toISOString().slice(0, 19)
    : null;
}
/** Executed reports carry all-day values as a plain day. */
const isDay = (value: FieldValue) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function createReportPresenter(
  result: Pick<ReportResult, "module" | "ownerNames" | "currency">,
  t: (key: MessageKey, values?: MessageValues) => string,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) {
  const fieldLabel = (field: FieldDefinition) => display.getFieldLabel(result.module, field);

  function cell(field: FieldDefinition | null, value: FieldValue): string {
    if (!field || value === null || value === undefined || value === "") return "";
    if (typeof value === "boolean") return t(value ? "reports.yes" : "reports.no");
    if (field.apiName === "Participants" && Array.isArray(value))
      return value.length ? String(value.length) : "";
    const shown = formatFieldValue(
      display.adaptField(result.module, field),
      value,
      result.ownerNames,
      format,
      { dateOnly: isDay(value), ...(result.currency ? { currencyCode: result.currency } : {}) },
    );
    if (shown.kind === "empty") return "";
    if (shown.kind === "link") return shown.link.text;
    return shown.kind === "audit" ? shown.name : shown.text;
  }

  function groupLabel(
    grouping: ReportGrouping,
    node: Pick<ReportGroupNode, "key" | "value">,
  ): string {
    if (node.key === null) return t("reports.emptyGroup");
    if (!grouping.unit) return cell(grouping.field, node.value) || node.key;
    const [year = "", month = "1"] = node.key.split("-");
    if (grouping.unit === "year") return year;
    if (grouping.unit === "quarter")
      return t("reports.quarterLabel", { quarter: Math.ceil(Number(month) / 3), year });
    if (grouping.unit === "month")
      return new Intl.DateTimeFormat(display.language === "tr" ? "tr-TR" : "en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${node.key}T00:00:00Z`));
    const day = formatDate(node.key, format);
    return grouping.unit === "week" ? t("reports.weekLabel", { day }) : day;
  }

  const presenter = {
    columnLabel: (column: ReportColumn) =>
      column.field
        ? fieldLabel(column.field)
        : t(`reports.metrics.${column.label.replaceAll(" ", "_")}` as MessageKey),
    groupingLabel: (grouping: ReportGrouping) =>
      grouping.unit
        ? t("reports.fieldBy", {
            field: fieldLabel(grouping.field),
            unit: t(`reports.unit.${grouping.unit}`),
          })
        : fieldLabel(grouping.field),
    aggregateLabel: (item: { field: FieldDefinition; function: ReportAggregateFunction }) =>
      t(`reports.aggregate.${item.function}`, { field: fieldLabel(item.field) }),
    /** Money keeps its currency; other numbers look like the same numbers in the rows. */
    aggregateValue: (item: { field: FieldDefinition }, value: number | null) =>
      value === null
        ? ""
        : item.field.dataType === "currency" && result.currency
          ? formatCurrency(value, result.currency, format)
          : (valueText(
              { ...item.field, dataType: "double" },
              Number(value.toFixed(2)),
              {},
              format,
            ) ?? ""),
    cell,
    groupLabel,
  };
  return presenter;
}
export type ReportPresenter = ReturnType<typeof createReportPresenter>;

export type ExportFormat = "xlsx" | "csv";
/** `shown`: groups, subtotals and total like the screen. `details`: one plain line per record. */
export type ExportLayout = "shown" | "details";
export const SHOWN_EXPORT_ROWS = 2000;

/** Typed cells of the file; CSV writes the same cells as text. */
export function exportRows(
  result: ReportResult,
  presenter: ReportPresenter,
  layout: ExportLayout,
  words: { recordCount: string; total: string },
): XlsxRow[] {
  const typed = (field: FieldDefinition | null, value: FieldValue): XlsxCell => {
    if (!field || value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return value;
    if (typeof value === "string" && field.dataType === "date") return { date: value };
    if (typeof value === "string" && field.dataType === "datetime") {
      if (isDay(value)) return { date: value };
      const time = wallTime(value, result.timeZone);
      return time ? { date: time } : value;
    }
    const text = presenter.cell(field, value);
    return isReportNumber(field) && /^-?\d{1,15}$/.test(String(value)) ? Number(value) : text;
  };
  const columns = result.columns.map(presenter.columnLabel);
  const cells = (row: ReportRow) =>
    row.values.map((value, index) => typed(result.columns[index]?.field ?? null, value));
  const levels = result.grouping.map(presenter.groupingLabel);
  if (layout === "details") {
    // Every line names its groups, so the file can be sorted or pivoted on its own.
    const path: string[] = [];
    return [
      { cells: [...levels, ...columns], bold: true },
      ...reportLines(result, true).flatMap((line): XlsxRow[] => {
        if (line.type === "row") return [{ cells: [...path, ...cells(line.row)] }];
        path.length = line.level;
        path.push(presenter.groupLabel(line.grouping, line.node));
        return [];
      }),
    ];
  }
  const blank = (count: number): null[] => Array.from({ length: count }, () => null);
  return [
    {
      cells: [
        ...levels,
        ...columns,
        words.recordCount,
        ...result.aggregates.map((item) =>
          item.field.dataType === "currency" && result.currency
            ? `${presenter.aggregateLabel(item)} (${result.currency})`
            : presenter.aggregateLabel(item),
        ),
      ],
      bold: true,
    },
    ...reportLines(result, true).map(
      (line): XlsxRow =>
        line.type === "row"
          ? { cells: [...blank(levels.length), ...cells(line.row)] }
          : {
              cells: [
                ...blank(line.level),
                presenter.groupLabel(line.grouping, line.node),
                ...blank(levels.length - line.level - 1 + columns.length),
                line.node.count,
                ...line.node.aggregates,
              ],
              bold: true,
            },
    ),
    {
      cells: [
        words.total,
        ...blank(Math.max(0, levels.length + columns.length - 1)),
        result.rowCount,
        ...result.totals,
      ],
      bold: true,
    },
  ];
}

const csvCell = (cell: XlsxCell, numberFormat: FormatOptions): string => {
  if (cell === null) return "";
  if (typeof cell === "number") return formatNumberInput(cell, numberFormat);
  return typeof cell === "object" ? cell.date.replace("T", " ") : String(cell);
};

export function exportFile(
  name: string,
  format: ExportFormat,
  rows: readonly XlsxRow[],
  /** Notation of numbers in a CSV file, as in record exports. */
  numberFormat: FormatOptions,
): { fileName: string; blob: Blob } {
  const fileName = `${name.replace(/[\\/:*?"<>|]/g, " ").trim() || "report"}.${format}`;
  if (format === "xlsx")
    return {
      fileName,
      blob: new Blob([serializeXlsx(name, rows) as BlobPart], { type: XLSX_MIME }),
    };
  const [head, ...body] = rows.map((row) => row.cells.map((cell) => csvCell(cell, numberFormat)));
  // The mark lets spreadsheet programs read Turkish letters in a plain CSV file.
  return {
    fileName,
    blob: new Blob(["\ufeff", serializeCsv(head ?? [], body)], { type: "text/csv;charset=utf-8" }),
  };
}

export function download({ fileName, blob }: { fileName: string; blob: Blob }) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
