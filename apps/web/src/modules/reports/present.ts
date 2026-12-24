import type { ReportAggregateFunction } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import { splitPath } from "@crm/core/definitions/report-relations";
import {
  CALENDAR_FISCAL_YEAR,
  type FormatOptions,
  fiscalSpanOf,
  formatCurrency,
  formatDate,
  formatNumberInput,
  wallClockAsUtc,
} from "@crm/core/format";
import { isMaskText } from "@crm/core/masking/model";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { serializeCsv } from "@crm/core/transfer/csv";
import { serializeXlsx, XLSX_MIME, type XlsxCell, type XlsxRow } from "@crm/core/transfer/xlsx";
import { formatFieldValue } from "@/components/records/field-format";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { fiscalSpanLabel } from "@/lib/fiscal-labels";
import { valueText } from "@/lib/records/value-text";
import { metricOf } from "./activity-summary";
import type {
  ReportColumn,
  ReportGrouping,
  ReportGroupNode,
  ReportRelationInfo,
  ReportResult,
  ReportRow,
} from "./port";

/** A group that begins on a line and covers `span` lines, its subtotal included. */
export interface OpenGroup {
  level: number;
  grouping: ReportGrouping;
  node: ReportGroupNode;
  span: number;
}
export type ReportLine = { opens: OpenGroup[] } & (
  | { type: "row"; row: ReportRow; index: number }
  | { type: "subtotal"; level: number; node: ReportGroupNode }
);

/**
 * Rows from top to bottom with the subtotal below each group. A group without a line of its own
 * gets one, so that its name and count are always there.
 */
export function reportLines(
  result: Pick<ReportResult, "rows" | "groups" | "grouping" | "aggregates">,
  details: boolean,
  subtotals = result.aggregates.length > 0,
): ReportLine[] {
  const lines: ReportLine[] = [];
  const rows = (start: number, count: number) => {
    if (!details) return;
    const end = Math.min(start + count, result.rows.length);
    for (let index = start; index < end; index++)
      lines.push({ type: "row", row: result.rows[index] as ReportRow, index, opens: [] });
  };
  const walk = (nodes: readonly ReportGroupNode[], level: number) => {
    for (const node of nodes) {
      const first = lines.length;
      if (node.groups.length) walk(node.groups, level + 1);
      else rows(node.start, node.count);
      if (subtotals || lines.length === first)
        lines.push({ type: "subtotal", level, node, opens: [] });
      lines[first]?.opens.unshift({
        level,
        grouping: result.grouping[level] as ReportGrouping,
        node,
        span: lines.length - first,
      });
    }
  };
  if (result.groups.length) walk(result.groups, 0);
  else rows(0, result.rows.length);
  return lines;
}

/** The label of a module that is joined to the report, with its link when two are the same. */
export function relationLabel(
  relation: ReportRelationInfo,
  all: readonly ReportRelationInfo[],
  primary: string,
  display: MetadataDisplayAdapter,
): string {
  if (relation.type === "subform" && relation.linkField)
    return display.getFieldLabel(primary, relation.linkField);
  const name = display.getModulePlural(relation.module);
  const same = all.filter((other) => other.module === relation.module).length > 1;
  if ((!same && relation.module !== primary) || !relation.linkField) return name;
  // A module that points to itself can be joined both ways: "Parent Account" and the accounts below.
  return relation.type === "parent"
    ? display.getFieldLabel(primary, relation.linkField)
    : `${name}, ${display.getFieldLabel(relation.module, relation.linkField)}`;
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
  result: Pick<ReportResult, "module" | "ownerNames" | "currency"> &
    Partial<Pick<ReportResult, "relations">>,
  t: (key: MessageKey, values?: MessageValues) => string,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) {
  const relations = result.relations ?? [];
  /** The module a field belongs to, and the field under its own name there. */
  const locate = (field: FieldDefinition) => {
    const { relation: key, field: apiName } = splitPath(field.apiName);
    const relation = relations.find((item) => item.key === key);
    return { relation, module: relation?.module ?? result.module, field: { ...field, apiName } };
  };
  const metricLabel = (name: string) =>
    t(`reports.metrics.${name.replaceAll(" ", "_")}` as MessageKey);
  const fieldLabel = (path: FieldDefinition) => {
    const metric = metricOf(path);
    if (metric) return metricLabel(metric);
    const { relation, module, field } = locate(path);
    const label = display.getFieldLabel(module, field);
    return relation
      ? `${label} (${relationLabel(relation, relations, result.module, display)})`
      : label;
  };

  function cell(
    path: FieldDefinition | null,
    value: FieldValue,
    /** Of the record, when it is not the home currency. */
    currency?: string | null,
  ): string {
    if (!path || value === null || value === undefined || value === "") return "";
    const { module, field } = locate(path);
    if (typeof value === "boolean") return t(value ? "reports.yes" : "reports.no");
    if (field.apiName === "Participants" && Array.isArray(value))
      return value.length ? String(value.length) : "";
    const shown = formatFieldValue(
      display.adaptField(module, field),
      value,
      result.ownerNames,
      format,
      {
        dateOnly: isDay(value),
        ...(currency || result.currency
          ? { currencyCode: currency ?? result.currency ?? undefined }
          : {}),
      },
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
    if (grouping.field.masked && isMaskText(node.value)) return String(node.value);
    if (!grouping.unit) return cell(grouping.field, node.value) || node.key;
    if (grouping.unit === "year" || grouping.unit === "quarter") {
      const fiscal = format.fiscalYear ?? CALENDAR_FISCAL_YEAR;
      return fiscalSpanLabel(fiscalSpanOf(fiscal, grouping.unit, node.key), fiscal, t);
    }
    if (grouping.unit === "month")
      return new Intl.DateTimeFormat(display.language === "tr" ? "tr-TR" : "en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${node.key}T00:00:00Z`));
    if (grouping.unit === "calendar_year") return node.key.slice(0, 4);
    const day = formatDate(node.key, format);
    return grouping.unit === "week" || grouping.unit === "fiscal_week"
      ? t("reports.weekLabel", { day })
      : day;
  }

  const presenter = {
    fieldLabel,
    isRelated: (field: FieldDefinition) => locate(field).relation !== undefined,
    columnLabel: (column: ReportColumn) =>
      column.field ? fieldLabel(column.field) : metricLabel(column.label),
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
  words: { recordCount: string; subtotal: string; total: string },
): XlsxRow[] {
  const typed = (
    field: FieldDefinition | null,
    value: FieldValue,
    currency?: string | null,
  ): XlsxCell => {
    if (!field || value === null || value === undefined || value === "") return null;
    // As a bare number it would be taken for the currency of the column and added up with it.
    if (currency && currency !== result.currency) return presenter.cell(field, value, currency);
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
    row.values.map((value, index) =>
      typed(result.columns[index]?.field ?? null, value, row.currencies?.[index]),
    );
  const levels = result.grouping.map(presenter.groupingLabel);
  if (layout === "details") {
    // Every line names its groups, so the file can be sorted or pivoted on its own.
    const path: string[] = [];
    return [
      { cells: [...levels, ...columns], bold: true },
      ...reportLines(result, true, false).flatMap((line): XlsxRow[] => {
        for (const { level, grouping, node } of line.opens) {
          path.length = level;
          path.push(presenter.groupLabel(grouping, node));
        }
        return line.type === "row" ? [{ cells: [...path, ...cells(line.row)] }] : [];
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
    ...reportLines(result, true, true).map((line): XlsxRow => {
      const names: XlsxCell[] = blank(levels.length);
      for (const { level, grouping, node } of line.opens)
        names[level] = presenter.groupLabel(grouping, node);
      if (line.type === "row") return { cells: [...names, ...cells(line.row)] };
      const [first, ...rest] = blank(levels.length - line.level - 1 + columns.length);
      return {
        cells: [
          ...names.slice(0, line.level + 1),
          ...(first === undefined ? [] : [words.subtotal, ...rest]),
          line.node.count,
          ...line.node.aggregates,
        ],
        bold: true,
      };
    }),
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
