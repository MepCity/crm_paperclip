import type { AssignmentRule, AutomationPort } from "../automation/types";
import type { CustomizationPort } from "../customization/types";
import type { Criteria } from "../records/contract";
import type { OrgContext } from "../tenancy/types";
import type { ReportCategory } from "./report-categories";
import type { ReportRelation } from "./report-relations";

export type { ReportRelation } from "./report-relations";
export type DefinitionCode = "validation" | "forbidden" | "not_found" | "conflict" | "unavailable";
export type DefinitionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: DefinitionCode } };
export type ReportDirection = "asc" | "desc";
export const REPORT_DATE_UNITS = ["day", "week", "month", "quarter", "year"] as const;
export const REPORT_CHART_DATE_UNITS = [
  "day",
  "week",
  "month",
  "calendar_quarter",
  "quarter",
  "year",
] as const;
/** What reports are stored with: quarters and years are fiscal ones, weeks calendar ones. */
export type StoredDateUnit = (typeof REPORT_DATE_UNITS)[number];
/** Dashboards also compare fiscal weeks and calendar years. */
export const COMPARED_DATE_UNITS = [
  "day",
  "week",
  "fiscal_week",
  "month",
  "quarter",
  "calendar_year",
  "year",
] as const;
export const REPORT_GROUP_UNITS = [...COMPARED_DATE_UNITS, "calendar_quarter"] as const;
export type ReportDateUnit = (typeof REPORT_GROUP_UNITS)[number];
export interface ReportGroup {
  field: string;
  direction: ReportDirection;
  /** Set exactly for date and date-time fields. */
  unit?: ReportDateUnit;
}
/** A level of a report. */
export interface ReportLevel extends ReportGroup {
  /** Orders the groups by the first summary of the report (or their record count), not by value. */
  by?: "summary";
  /** The groups stand side by side, as the columns of a matrix. Such levels come last. */
  axis?: "column";
}
export const NUMERIC_REPORT_AGGREGATES = ["sum", "average", "min", "max"] as const;
export const REPORT_AGGREGATES = [...NUMERIC_REPORT_AGGREGATES, "unique"] as const;
export type ReportAggregateFunction = (typeof REPORT_AGGREGATES)[number];
export interface ReportAggregate {
  field: string;
  function: ReportAggregateFunction;
}
export interface ReportSort {
  field: string;
  direction: ReportDirection;
}
export const MAX_REPORT_GROUPS = 3;
/** Levels of a matrix that stand side by side, besides those above. */
export const MAX_REPORT_COLUMN_GROUPS = 2;
/** One number per group: how many records, or a calculation over a number field. */
export type ReportMeasure =
  | { function: "count" }
  | { function: ReportAggregateFunction; field: string };
export const REPORT_CHART_TYPES = [
  "column",
  "bar",
  "line",
  "pie",
  "donut",
  "table",
  "funnel",
  "waterfall",
] as const;
export const REPORT_CHART_ORDERS = ["group", "value_desc", "value_asc"] as const;
export type ReportChartOrder = (typeof REPORT_CHART_ORDERS)[number];
/** The chart above a report. It draws the records of the report, whatever they are grouped by. */
export interface ReportChart {
  type: (typeof REPORT_CHART_TYPES)[number];
  measure: ReportMeasure;
  grouping: ReportGroup;
  order: ReportChartOrder;
  /** The first groups only; null shows all of them. */
  limit: number | null;
}
export interface JoinedReportPart
  extends Pick<
    ReportInput,
    "name" | "module" | "columns" | "criteria" | "aggregates" | "sort" | "related" | "quickViewId"
  > {
  /** Identifies a selection in the editor. Execution never looks up the source. */
  sourceId?: string;
  /** Editor transport only. Replaced with criteria before validating or storing the definition. */
  sealedCriteria?: string;
}

export interface ReportInput {
  name: string;
  description: string;
  module: string;
  columns: readonly string[];
  categories?: readonly ReportCategory[];
  joined?: readonly JoinedReportPart[];
  criteria: Criteria | null;
  /** Saved list view of the primary module, evaluated with the reader's access. */
  quickViewId?: string;
  /** Outermost level first; empty for a plain list. */
  grouping: readonly ReportLevel[];
  /** Summaries per group and for the whole report. */
  aggregates: readonly ReportAggregate[];
  sort: ReportSort | null;
  /** Free text; an empty string means no folder. */
  folder: string;
  /** Modules joined to `module`. Absent in reports over a single module. */
  related?: readonly ReportRelation[];
}
export interface ReportDefinition extends ReportInput {
  id: string;
  revision: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  /** This row holds what somebody changed about the ready-made report of this id. */
  readyId?: string;
}
/** The key under which a ready-made report is stored once somebody changes it. */
const READY_KEY = "ready:";
export const readyReportKey = (id: string) => `${READY_KEY}${id}`;
export const readyReportId = (key: unknown): { readyId?: string } =>
  typeof key === "string" && key.startsWith(READY_KEY)
    ? { readyId: key.slice(READY_KEY.length) }
    : {};
/** A ready-made report that somebody changed, moved or deleted. */
export interface ChangedReadyReport {
  definition: ReportDefinition & { readyId: string };
  deleted: boolean;
}
/** What one user did with a report, ready-made ones included. */
export interface ReportUserState {
  reportId: string;
  favorite: boolean;
  viewedAt: string | null;
}
export interface OrganizationAddress {
  id: string;
  displayName: string;
  address: string;
  /** The profiles that may use it; null stands for everyone. */
  profileIds: string[] | null;
  /** Only a verified address may send (A6-13); no provider verifies one yet. */
  status: "unverified" | "verified";
  createdBy: string;
  createdAt: string;
}
export interface CreateOptions {
  idempotencyKey: string;
}
export interface ReportDefinitionPort {
  /** Without the ready-made reports, which `changedReady` answers. */
  list(ctx: OrgContext): Promise<DefinitionResult<readonly ReportDefinition[]>>;
  get(ctx: OrgContext, id: string): Promise<DefinitionResult<ReportDefinition>>;
  create(
    ctx: OrgContext,
    input: ReportInput,
    options: CreateOptions,
  ): Promise<DefinitionResult<ReportDefinition>>;
  update(
    ctx: OrgContext,
    input: ReportInput & { id: string },
    options: { expectedRevision: number },
  ): Promise<DefinitionResult<ReportDefinition>>;
  /** Deleted reports the actor may restore. */
  listDeleted(ctx: OrgContext): Promise<DefinitionResult<readonly ReportDefinition[]>>;
  remove(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  restore(ctx: OrgContext, id: string): Promise<DefinitionResult<ReportDefinition>>;
  /** Puts a report into a folder and leaves the rest of it alone. */
  move(ctx: OrgContext, id: string, folder: string): Promise<DefinitionResult<null>>;
  /** The ready-made reports of this organization that are no longer as delivered. */
  changedReady(ctx: OrgContext): Promise<DefinitionResult<readonly ChangedReadyReport[]>>;
  /**
   * Changes a ready-made report for the whole organization; administrators only. `builtIn` is
   * the report as delivered and comes from the server, never from the client.
   */
  changeReady(
    ctx: OrgContext,
    report: { id: string; builtIn: ReportInput },
    change:
      | { input: ReportInput; expectedRevision: number }
      | { folder: string }
      | { deleted: boolean },
  ): Promise<DefinitionResult<ReportDefinition>>;
  /** The actor's own favourites and last views. */
  states(ctx: OrgContext): Promise<DefinitionResult<readonly ReportUserState[]>>;
  setFavorite(
    ctx: OrgContext,
    reportId: string,
    favorite: boolean,
  ): Promise<DefinitionResult<null>>;
  markViewed(ctx: OrgContext, reportId: string): Promise<DefinitionResult<null>>;
  /** Null: the report has no chart. */
  chart(ctx: OrgContext, reportId: string): Promise<DefinitionResult<ReportChart | null>>;
  /**
   * Whoever may change a saved report may change its chart; null removes it. `builtIn` is given
   * by the server for a report that is not stored: only administrators change its chart.
   */
  setChart(
    ctx: OrgContext,
    report: { id: string; builtIn?: Pick<ReportInput, "module" | "related"> },
    chart: ReportChart | null,
  ): Promise<DefinitionResult<null>>;
}
/** Writable extension; the existing workflow read projection remains read-only. */
export interface AssignmentDefinitionPort extends AutomationPort {
  createAssignmentShell(
    ctx: OrgContext,
    input: { module: string; name: string; description: string },
    options: CreateOptions,
  ): Promise<DefinitionResult<AssignmentRule>>;
}
export interface OrganizationAddressPort {
  list(ctx: OrgContext): Promise<DefinitionResult<readonly OrganizationAddress[]>>;
  add(
    ctx: OrgContext,
    input: { displayName: string; address: string; profileIds?: readonly string[] | null },
    options: CreateOptions,
  ): Promise<DefinitionResult<OrganizationAddress>>;
}
export type DefinitionFamily =
  | "report_definitions"
  | "assignment_shells"
  | "organization_email_addresses";
export type DefinitionRow = ReportDefinition | AssignmentRule | OrganizationAddress;
/** Internal repository; composition must expose authorized ports, never this raw store. */
export interface DefinitionRepository {
  list(ctx: OrgContext, family: DefinitionFamily): Promise<readonly DefinitionRow[]>;
  get(ctx: OrgContext, family: DefinitionFamily, id: string): Promise<DefinitionRow | null>;
  getByIdempotencyKey(
    ctx: OrgContext,
    family: DefinitionFamily,
    key: string,
  ): Promise<DefinitionRow | null>;
  create(
    ctx: OrgContext,
    family: DefinitionFamily,
    input:
      | ReportInput
      | { module: string; name: string; description: string }
      | { displayName: string; address: string },
    key: string,
  ): Promise<DefinitionRow>;
  updateReport(
    ctx: OrgContext,
    input: ReportInput & { id: string },
    revision: number,
  ): Promise<ReportDefinition>;
  listDeletedReports(ctx: OrgContext): Promise<readonly ReportDefinition[]>;
  setReportDeleted(ctx: OrgContext, id: string, deleted: boolean): Promise<ReportDefinition>;
  reportStates(ctx: OrgContext): Promise<readonly ReportUserState[]>;
  setReportState(
    ctx: OrgContext,
    reportId: string,
    change: { favorite: boolean } | { viewed: true },
  ): Promise<void>;
  reportChart(ctx: OrgContext, reportId: string): Promise<ReportChart | null>;
  setReportChart(ctx: OrgContext, reportId: string, chart: ReportChart | null): Promise<void>;
}
export interface DefinitionMetadata extends Pick<CustomizationPort, "readEffective"> {
  /** Modules that this person is told nothing about: they answer like one that is not there. */
  closedModules?(ctx: OrgContext): Promise<ReadonlySet<string>>;
}
export interface DefinitionDependencies {
  repository: DefinitionRepository;
  customization: DefinitionMetadata;
  /** Resolved by server authorization, never from client payloads. */
  canManageReports(ctx: OrgContext): Promise<boolean>;
  /** Profile source for non-administrator members (`admin.manageAutomation`, ADR 0017 §7.3). */
  access?: import("../access-gate").AccessLoader;
}
