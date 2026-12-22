import type { ReportAggregate, ReportDateUnit, ReportInput } from "@crm/core/definitions";
import type { FieldDefinition, FieldValue } from "@crm/core/records";

/** One line of the report list, for the person who asks. */
export interface ReportListItem {
  id: string;
  name: string;
  description: string;
  /** Free text of a saved report; ready-made reports use `systemFolder`. */
  folder: string;
  systemFolder: "outreach" | "meeting" | null;
  module: string;
  createdBy: { id: string; name: string } | null;
  lastViewedAt: string | null;
  favorite: boolean;
  deleted: boolean;
  /** Edit, delete or restore. */
  canManage: boolean;
  canClone: boolean;
}

export interface ReportColumn {
  label: string;
  /** Null: a metric this application does not record, so every value stays empty. */
  field: FieldDefinition | null;
}

export interface ReportRow {
  id: string;
  values: readonly FieldValue[];
}

export interface ReportGrouping {
  field: FieldDefinition;
  unit: ReportDateUnit | null;
}

/** A group covers `rows.slice(start, start + count)` of the ordered rows. */
export interface ReportGroupNode {
  /** Null: the records without a value. They are listed, not dropped. */
  key: string | null;
  value: FieldValue;
  start: number;
  count: number;
  aggregates: readonly (number | null)[];
  groups: readonly ReportGroupNode[];
}

/** `untracked` columns have no data source; `hidden` fields are not visible to this person. */
export type ReportNote = "untracked" | "hiddenFields" | "hiddenFilter";

/** Values, not text: the screen and the exports format them for the person's own settings. */
export interface ReportResult extends Pick<ReportInput, "name" | "description" | "module"> {
  id: string;
  systemReport: boolean;
  columns: readonly ReportColumn[];
  grouping: readonly ReportGrouping[];
  aggregates: readonly (Omit<ReportAggregate, "field"> & { field: FieldDefinition })[];
  /** Ordered and cut at the requested limit; counts and totals cover every record. */
  rows: readonly ReportRow[];
  rowCount: number;
  groups: readonly ReportGroupNode[];
  totals: readonly (number | null)[];
  ownerNames: Readonly<Record<string, string>>;
  /** Records hold no currency of their own: every amount is in the organization's currency. */
  currency: string | null;
  timeZone: string;
  notes: readonly ReportNote[];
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
