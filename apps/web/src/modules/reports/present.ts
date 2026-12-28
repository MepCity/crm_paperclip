import type { ReportAggregateFunction } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import { recordCountModule, splitPath } from "@crm/core/definitions/report-relations";
import {
  CALENDAR_FISCAL_YEAR,
  type FormatOptions,
  fiscalSpanOf,
  formatCurrency,
  formatDate,
  formatNumber,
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
import { nameFields } from "@/server/record-name";
import { metricOf } from "./activity-summary";
import { joinedDetailRow } from "./engine";
import type {
  ReportColumn,
  ReportGrouping,
  ReportGroupNode,
  ReportRelationInfo,
  ReportResult,
  ReportRow,
} from "./port";
import { reportRowCount } from "./report-count";

/**
 * Summaries stand below the column they add up. A summary of a field that is no column gets an
 * column of its own.
 */
export function tableColumns(result: ReportResult) {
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

/** One line of a matrix: a row group with its cells, a subtotal, or the grand total. */
export interface MatrixLine {
  id: string;
  opens: OpenGroup[];
  /** The level the subtotal closes; null on the line of a group and on the grand total. */
  subtotal: number | null;
  /** One per column, null where no record stands. */
  cells: readonly (Pick<ReportGroupNode, "count" | "primaryCount" | "aggregates"> | null)[];
  total: Pick<ReportGroupNode, "count" | "primaryCount" | "aggregates">;
}
export interface MatrixLayout {
  rowLevels: readonly ReportGrouping[];
  columnLevels: readonly ReportGrouping[];
  /** The headings of each column level, with the number of columns below them. */
  headings: readonly (readonly { node: ReportGroupNode; span: number; path: string }[])[];
  /** Names each column for its cells. */
  columns: readonly string[];
  lines: readonly MatrixLine[];
  total: MatrixLine;
}

/** The groups of a matrix as lines and columns; null when the report is none. */
export function matrixLayout(
  result: Pick<
    ReportResult,
    "groups" | "grouping" | "matrix" | "rowCount" | "primaryCount" | "totals"
  >,
  subtotals = true,
): MatrixLayout | null {
  const { matrix } = result;
  if (!matrix) return null;
  const rowLevels = result.grouping.filter(({ axis }) => !axis);
  const columnLevels = result.grouping.slice(rowLevels.length);
  const headings: { node: ReportGroupNode; span: number; path: string }[][] = columnLevels.map(
    () => [],
  );
  const leaves: { keys: (string | null)[]; node: ReportGroupNode }[] = [];
  const spread = (nodes: readonly ReportGroupNode[], keys: (string | null)[]): number =>
    nodes.reduce((sum, node) => {
      const own = [...keys, node.key];
      const heading = { node, span: 1, path: JSON.stringify(own) };
      headings[keys.length]?.push(heading);
      if (node.groups.length) heading.span = spread(node.groups, own);
      else leaves.push({ keys: own, node });
      return sum + heading.span;
    }, 0);
  spread(matrix.columns, []);
  /** Every group below `nodes` under the keys that lead to it. */
  const byPath = (nodes: readonly ReportGroupNode[]) => {
    const found = new Map<string, ReportGroupNode>();
    const collect = (list: readonly ReportGroupNode[], keys: readonly (string | null)[]) => {
      for (const node of list) {
        const own = [...keys, node.key];
        found.set(JSON.stringify(own), node);
        collect(node.groups, own);
      }
    };
    collect(nodes, []);
    return found;
  };
  const columns = leaves.map(({ keys }) => JSON.stringify(keys));
  const cellsOf = (nodes: readonly ReportGroupNode[]) => {
    const found = byPath(nodes);
    return columns.map((path) => found.get(path) ?? null);
  };
  const summed = subtotals ? matrix.subtotals.map(byPath) : [];
  const lines: MatrixLine[] = [];
  const walk = (nodes: readonly ReportGroupNode[], level: number, keys: (string | null)[]) => {
    for (const node of nodes) {
      const first = lines.length;
      const own = [...keys, node.key];
      if (level === rowLevels.length - 1)
        lines.push({
          id: JSON.stringify(own),
          opens: [],
          subtotal: null,
          cells: cellsOf(node.groups),
          total: node,
        });
      else {
        walk(node.groups, level + 1, own);
        const id = JSON.stringify(own);
        if (subtotals)
          lines.push({
            id: `subtotal ${id}`,
            opens: [],
            subtotal: level,
            cells: cellsOf(summed[level]?.get(id)?.groups ?? []),
            total: node,
          });
      }
      lines[first]?.opens.unshift({
        level,
        grouping: rowLevels[level] as ReportGrouping,
        node,
        span: lines.length - first,
      });
    }
  };
  if (rowLevels.length) walk(result.groups, 0, []);
  return {
    rowLevels,
    columnLevels,
    headings,
    columns,
    lines,
    total: {
      id: "total",
      opens: [],
      subtotal: null,
      cells: leaves.map(({ node }) => node),
      total: { count: reportRowCount(result), aggregates: result.totals },
    },
  };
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
  const anchor = relation.from && all.find((other) => other.key === relation.from);
  const source = anchor ? anchor.module : primary;
  // A module that points to itself can be joined both ways: "Parent Account" and the accounts below.
  const label =
    (!same && relation.module !== source) || !relation.linkField
      ? name
      : relation.type === "parent"
        ? display.getFieldLabel(source, relation.linkField)
        : `${name}, ${display.getFieldLabel(relation.module, relation.linkField)}`;
  return anchor ? `${relationLabel(anchor, all, primary, display)} › ${label}` : label;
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

export const calendarQuarterLabel = (
  key: string,
  t: (key: MessageKey, values?: MessageValues) => string,
) =>
  t("reports.quarterLabel", {
    year: key.slice(0, 4),
    quarter: Math.ceil(Number(key.slice(5, 7)) / 3),
  });

function reportPresenter(
  result: Pick<ReportResult, "module" | "ownerNames" | "currency"> &
    Partial<Pick<ReportResult, "relations">>,
  t: (key: MessageKey, values?: MessageValues) => string,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
  forExport = false,
) {
  const displayField = (field: FieldDefinition): FieldDefinition =>
    forExport && field.dataType === "double" && field.formula
      ? { ...field, formula: undefined }
      : field;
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
    const countModule = recordCountModule(path.apiName);
    if (countModule)
      return t("reports.aggregate.unique", { field: display.getModulePlural(countModule) });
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
      display.adaptField(module, displayField(field)),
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
    if (grouping.unit === "calendar_quarter") return calendarQuarterLabel(node.key, t);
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
    bandLabel: (name: string, count: number) =>
      t("reports.joined.band", { name, count }).toLocaleUpperCase(display.language),
    fieldLabel,
    isRelated: (field: FieldDefinition) => locate(field).relation !== undefined,
    isRecordName: (path: FieldDefinition | null) => {
      if (!path) return false;
      const { module, field } = locate(path);
      return nameFields(module).includes(field.apiName);
    },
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
      recordCountModule(item.field.apiName)
        ? fieldLabel(item.field)
        : t(`reports.aggregate.${item.function}`, { field: fieldLabel(item.field) }),
    /** Money keeps its currency; other numbers look like the same numbers in the rows. */
    aggregateValue: (
      item: { field: FieldDefinition; function?: ReportAggregateFunction },
      value: number | null,
    ) =>
      value === null
        ? ""
        : item.function === "unique"
          ? formatNumber(value, format)
          : item.field.dataType === "currency" && result.currency
            ? formatCurrency(value, result.currency, format)
            : (valueText(
                {
                  ...displayField(item.field),
                  dataType: "double",
                  ...(item.field.dataType !== "double" ? { formula: undefined } : {}),
                },
                Number(value.toFixed(2)),
                {},
                format,
              ) ?? ""),
    cell,
    groupLabel,
  };
  return presenter;
}
export function createReportPresenter(
  result: Parameters<typeof reportPresenter>[0],
  t: Parameters<typeof reportPresenter>[1],
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) {
  const presenter = (forExport: boolean) => ({
    ...reportPresenter(result, t, display, format, forExport),
    forPart: (part: ReportResult) => reportPresenter(part, t, display, format, forExport),
  });
  return { ...presenter(false), forExport: () => presenter(true) };
}
export type ReportPresenter = ReturnType<typeof createReportPresenter>;

export function joinedBands(
  parts: NonNullable<ReportResult["joined"]>["parts"],
  presenter: Pick<ReportPresenter, "forPart" | "bandLabel">,
) {
  return parts.flatMap((part, index) => {
    if (!part) return [];
    const { columns, extra, summariesAt } = tableColumns(part);
    return [
      {
        part,
        index,
        columns,
        extra,
        summariesAt,
        columnKeys: [...columns, ...extra].map(({ field, label }) => field?.apiName ?? label),
        presenter: presenter.forPart(part),
        label: presenter.bandLabel(part.name, index + 1),
      },
    ];
  });
}

export type ExportFormat = "xlsx" | "csv";
/** `shown`: groups, subtotals and total like the screen. `details`: one plain line per record. */
export type ExportLayout = "shown" | "details";
export const SHOWN_EXPORT_ROWS = 2000;

function typedReportCell(
  result: ReportResult,
  presenter: Pick<ReportPresenter, "cell">,
  field: FieldDefinition | null,
  value: FieldValue,
  currency?: string | null,
): XlsxCell {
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
}

function joinedExportRows(
  result: ReportResult,
  joined: NonNullable<ReportResult["joined"]>,
  presenter: ReturnType<ReportPresenter["forExport"]>,
  layout: ExportLayout,
  words: { recordCount: string; subtotal: string; total: string },
): XlsxRow[] {
  const bands = joinedBands(joined.parts, presenter);
  const grouping = result.grouping[0];
  const headers: XlsxRow[] = [
    {
      bold: true,
      cells: [
        null,
        ...bands.flatMap(({ label, columns, extra }) => [
          label,
          ...Array<null>(columns.length + extra.length).fill(null),
        ]),
      ],
    },
    {
      bold: true,
      cells: [
        grouping ? presenter.groupingLabel(grouping) : null,
        ...bands.flatMap((band) => [
          ...[...band.columns, ...band.extra].map(band.presenter.columnLabel),
          words.recordCount,
        ]),
      ],
    },
  ];
  const totals = (group: (typeof joined.groups)[number] | null) =>
    bands.flatMap((band): XlsxCell[] => {
      const node = group?.parts[band.index];
      const values = group ? (node?.aggregates ?? []) : band.part.totals;
      return [
        ...band.summariesAt.map((indexes): XlsxCell => {
          if (indexes.length <= 1) return values[indexes[0] ?? -1] ?? null;
          return (
            indexes
              .flatMap((index) => {
                const item = band.part.aggregates[index];
                const value = values[index];
                return item && value != null
                  ? [
                      `${band.presenter.aggregateLabel(item)} ${band.presenter.aggregateValue(item, value)}`,
                    ]
                  : [];
              })
              .join("\n") || null
          );
        }),
        group ? (node?.count ?? 0) : band.part.rowCount,
      ];
    });
  const rows = [...headers];
  for (const group of joined.groups) {
    const label = grouping ? presenter.groupLabel(grouping, group) : null;
    for (let index = 0; index < group.shown; index++) {
      const detail = joinedDetailRow(group, joined.parts, index);
      rows.push({
        cells: [
          layout === "details" || index === 0 ? label : null,
          ...bands.flatMap((band): XlsxCell[] => {
            const row = detail[band.index];
            return [
              ...band.columns.map(({ field }, col) =>
                typedReportCell(
                  band.part,
                  band.presenter,
                  field,
                  row?.values[col] ?? null,
                  row?.currencies?.[col],
                ),
              ),
              ...band.extra.map(({ label }) => row?.uniqueRecords?.[label] ?? null),
              null,
            ];
          }),
        ],
      });
    }
    if (layout === "shown")
      rows.push({
        bold: true,
        cells: [
          !group.shown && label ? `${label} — ${words.subtotal}` : words.subtotal,
          ...totals(group),
        ],
      });
  }
  if (layout === "shown" && bands.length)
    rows.push({ bold: true, cells: [words.total, ...totals(null)] });
  return rows;
}

/** Typed cells of the file; CSV writes the same cells as text. */
export function exportRows(
  result: ReportResult,
  display: ReportPresenter,
  layout: ExportLayout,
  words: { recordCount: string; subtotal: string; total: string },
): XlsxRow[] {
  const presenter = display.forExport();
  if (result.joined) return joinedExportRows(result, result.joined, presenter, layout, words);
  const columns = result.columns.map(presenter.columnLabel);
  const recordCounts = result.aggregates.filter(({ field }) => recordCountModule(field.apiName));
  const cells = (row: ReportRow) =>
    row.values.map((value, index) =>
      typedReportCell(
        result,
        presenter,
        result.columns[index]?.field ?? null,
        value,
        row.currencies?.[index],
      ),
    );
  const countNames = recordCounts.map(presenter.aggregateLabel);
  const levels = result.grouping.map(presenter.groupingLabel);
  if (layout === "details") {
    // Every line names its groups, so the file can be sorted or pivoted on its own.
    const path: string[] = [];
    return [
      { cells: [...levels, ...columns, ...countNames], bold: true },
      ...reportLines(result, true, false).flatMap((line): XlsxRow[] => {
        for (const { level, grouping, node } of line.opens) {
          path.length = level;
          path.push(presenter.groupLabel(grouping, node));
        }
        return line.type === "row"
          ? [
              {
                cells: [
                  ...path,
                  ...cells(line.row),
                  ...recordCounts.map(
                    ({ field }) => line.row.uniqueRecords?.[field.apiName] ?? null,
                  ),
                ],
              },
            ]
          : [];
      }),
    ];
  }
  const blank = (count: number): null[] => Array.from({ length: count }, () => null);
  const aggregateNames = result.aggregates.map((item) =>
    item.function !== "unique" && item.field.dataType === "currency" && result.currency
      ? `${presenter.aggregateLabel(item)} (${result.currency})`
      : presenter.aggregateLabel(item),
  );
  const matrix = matrixLayout(result);
  if (matrix) {
    const { rowLevels, columnLevels } = matrix;
    const measures = [words.recordCount, ...aggregateNames];
    const lead = Math.max(1, rowLevels.length);
    const figures = (item: MatrixLine["total"] | null): XlsxCell[] =>
      item
        ? [reportRowCount(item), ...item.aggregates]
        : [0, ...result.aggregates.map((item) => (item.function === "unique" ? 0 : null))];
    const all = ({ cells: values, total }: MatrixLine) => [...values, total].flatMap(figures);
    return [
      ...columnLevels.map(
        (grouping, level): XlsxRow => ({
          cells: [
            ...blank(lead - 1),
            presenter.groupingLabel(grouping),
            ...(matrix.headings[level] ?? []).flatMap(({ node, span }) => [
              presenter.groupLabel(grouping, node),
              ...blank(span * measures.length - 1),
            ]),
            ...(level === 0 ? [words.total] : []),
          ],
          bold: true,
        }),
      ),
      {
        cells: [
          ...(rowLevels.length ? rowLevels.map(presenter.groupingLabel) : [null]),
          ...[...matrix.columns, ""].flatMap(() => measures),
        ],
        bold: true,
      },
      ...matrix.lines.map((line): XlsxRow => {
        const names: XlsxCell[] = blank(lead);
        for (const { level, grouping, node } of line.opens)
          names[level] = presenter.groupLabel(grouping, node);
        if (line.subtotal !== null) names[line.subtotal + 1] = words.subtotal;
        return {
          cells: [...names, ...all(line)],
          ...(line.subtotal !== null ? { bold: true } : {}),
        };
      }),
      { cells: [words.total, ...blank(lead - 1), ...all(matrix.total)], bold: true },
    ];
  }
  return [
    {
      cells: [...levels, ...columns, words.recordCount, ...aggregateNames],
      bold: true,
    },
    ...reportLines(result, true, true).map((line): XlsxRow => {
      const names: XlsxCell[] = blank(levels.length);
      for (const { level, grouping, node } of line.opens)
        names[level] = presenter.groupLabel(grouping, node);
      if (line.type === "row")
        return {
          cells: [
            ...names,
            ...cells(line.row),
            ...(recordCounts.length
              ? [
                  null,
                  ...result.aggregates.map(
                    ({ field }) => line.row.uniqueRecords?.[field.apiName] ?? null,
                  ),
                ]
              : []),
          ],
        };
      const [first, ...rest] = blank(levels.length - line.level - 1 + columns.length);
      return {
        cells: [
          ...names.slice(0, line.level + 1),
          ...(first === undefined ? [] : [words.subtotal, ...rest]),
          reportRowCount(line.node),
          ...line.node.aggregates,
        ],
        bold: true,
      };
    }),
    {
      cells: [
        words.total,
        ...blank(Math.max(0, levels.length + columns.length - 1)),
        reportRowCount(result),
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
