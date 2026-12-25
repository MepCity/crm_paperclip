import type {
  ReportAggregate,
  ReportAggregateFunction,
  ReportChart,
  ReportDateUnit,
  ReportInput,
} from "@crm/core/definitions";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { SystemFolder } from "./ready-made";

/** One line of the report list, for the person who asks. */
export interface ReadyTexts {
  name: boolean;
  description: boolean;
}
export interface ReportListItem {
  id: string;
  name: string;
  description: string;
  /** Free text; a report in one of the ready-made folders has `systemFolder` instead. */
  folder: string;
  systemFolder: SystemFolder | null;
  /** A ready-made report, and which of its texts are still the delivered ones. */
  ready?: ReadyTexts;
  module: string;
  createdBy: { id: string; name: string } | null;
  lastViewedAt: string | null;
  favorite: boolean;
  deleted: boolean;
  /** Move, delete or restore. */
  canManage: boolean;
  /** Stored conditions can express everything the report does. */
  canEdit: boolean;
  canClone: boolean;
  /** Create, change or remove the chart. */
  canChart: boolean;
  joined?: boolean;
  /** A ready-made report the list leaves out unless somebody marked it. */
  offList?: boolean;
  /** Has a schedule (the "Scheduled" folder). */
  scheduled?: boolean;
}

export interface ReportColumn {
  label: string;
  /** Null: a metric this application does not record, so every value stays empty. */
  field: FieldDefinition | null;
}

export interface ReportRow {
  id: string;
  values: readonly FieldValue[];
  /** Detail values of distinct record columns, keyed by their report paths. */
  uniqueRecords?: Readonly<Record<string, 1 | null>>;
  /** Currency of each amount, for records that have one; null stands for the home currency. */
  currencies?: readonly (string | null)[];
}

export interface ReportGrouping {
  field: FieldDefinition;
  unit: ReportDateUnit | null;
  /** Its groups stand side by side; see `ReportMatrix`. */
  axis?: "column";
}
/** What a matrix needs besides the groups: the figures of its headings and subtotals. */
export interface ReportMatrix {
  /** The groups of the column levels alone, over all records: headings and grand totals. */
  columns: readonly ReportGroupNode[];
  /** For each row level but the last: its groups, split by the column levels. */
  subtotals: readonly (readonly ReportGroupNode[])[];
}

/** A group covers `rows.slice(start, start + count)` of the ordered rows. */
export interface ReportGroupNode {
  /** Null: the records without a value. They are listed, not dropped. */
  key: string | null;
  value: FieldValue;
  start: number;
  count: number;
  /** Distinct primary records when each can contribute several detail rows. */
  primaryCount?: number;
  aggregates: readonly (number | null)[];
  groups: readonly ReportGroupNode[];
}

/** `untracked` columns have no data source; `hidden` fields are not visible to this person. */
export type ReportNote =
  | "untracked"
  | "hiddenFields"
  | "hiddenFilter"
  | "quickViewUnavailable"
  /** A number of one record stands on several rows and contributes once per group and in the grand total. */
  | "repeated"
  /** The related records multiply to more rows than a report can hold; none is shown. */
  | "tooManyRows"
  /** More groups than a matrix can show side by side; they stand below each other. */
  | "tooManyColumns";

/** A module joined to the report's own; fields of it are named by `relatedPath(key, …)`. */
export interface ReportRelationInfo {
  key: string;
  type: "parent" | "child" | "subform";
  module: string;
  from?: string | undefined;
  /** Null when this person may not see the link. */
  linkField: FieldDefinition | null;
}

export interface MeasureInfo {
  function: "count" | ReportAggregateFunction;
  /** Null for the record count. */
  field: FieldDefinition | null;
}
/** One bar, slice or point of a chart. */
export interface ChartPoint {
  /** Null: the records without a value. */
  key: string | null;
  value: FieldValue;
  count: number;
  /** Null: no record of the group has a value, which is not zero. */
  amount: number | null;
}
/** Groups left out by "first N"; `amount` only where a sum of them means something. */
export interface ChartRest {
  groups: number;
  count: number;
  amount: number | null;
}
/** The chart of a report, computed from the very records the table shows. */
export interface ReportChartResult {
  definition: ReportChart;
  /** Null: the chart needs a field this person may not see. */
  drawing: {
    measure: MeasureInfo;
    grouping: ReportGrouping;
    points: readonly ChartPoint[];
    rest: ChartRest | null;
    amount: number | null;
    /** The home currency when the measure is money. */
    currency: string | null;
  } | null;
}

/** Values, not text: the screen and the exports format them for the person's own settings. */
export interface JoinedReportResult {
  parts: readonly (ReportResult | null)[];
  groups: readonly JoinedReportGroup[];
  detailCount: number;
}

export interface JoinedReportGroup {
  key: string | null;
  value: FieldValue;
  parts: readonly (ReportGroupNode | null)[];
  count: number;
  shown: number;
}

export interface ReportResult extends Pick<ReportInput, "name" | "description" | "module"> {
  id: string;
  relations: readonly ReportRelationInfo[];
  systemReport: boolean;
  /** Not read from the records of `module`: nothing to filter, and a row is no record. */
  fixed?: boolean;
  joined?: JoinedReportResult;
  columns: readonly ReportColumn[];
  grouping: readonly ReportGrouping[];
  aggregates: readonly (Omit<ReportAggregate, "field"> & { field: FieldDefinition })[];
  /** Ordered and cut at the requested limit; counts and totals cover every record. */
  rows: readonly ReportRow[];
  rowCount: number;
  /** Distinct primary records in a report with chained relations. */
  primaryCount?: number;
  groups: readonly ReportGroupNode[];
  /** Present when some levels are columns, unless there are too many. */
  matrix?: ReportMatrix;
  /** Only the first rows were read or kept; nothing covers more than them. */
  preview?: boolean;
  totals: readonly (number | null)[];
  ownerNames: Readonly<Record<string, string>>;
  /** The home currency: groups and totals are in it, rows unless they name their own. */
  currency: string | null;
  timeZone: string;
  notes: readonly ReportNote[];
  chart: ReportChartResult | null;
  /** Some values stand behind a mask that this person may lift. */
  covered?: boolean;
  updatedAt: string;
}

/** A report whose cells are finished texts, such as the ads summary. */
export interface TextReport {
  id: string;
  name: string;
  updatedAt: string;
  headings: readonly string[];
  rows: readonly (readonly string[])[];
}
export interface TextReportPort {
  getReport(id: string): Promise<TextReport | null>;
}
