import type {
  CreateOptions,
  DefinitionResult,
  ReportChartOrder,
  ReportGroup,
  ReportMeasure,
} from "../definitions/types";
import type { Criteria } from "../records/contract";
import type { OrgContext } from "../tenancy/types";

export const DASHBOARD_COMPONENT_TYPES = [
  "kpi",
  "column",
  "bar",
  "line",
  "pie",
  "donut",
  "table",
  "funnel",
  "waterfall",
  "target",
  /** Several measures side by side, month by month. */
  "monitor",
  /** Periods that differ from the ones before them. */
  "anomaly",
  /** Two groupings against each other. */
  "cohort",
  /** Two measures against each other. */
  "quadrant",
] as const;
export type DashboardComponentType = (typeof DASHBOARD_COMPONENT_TYPES)[number];
/** Components that show one number instead of one element per group. */
export const isSingleValue = (type: DashboardComponentType) => type === "kpi" || type === "target";

export const DASHBOARD_PERIODS = [
  "today",
  "yesterday",
  "this_week",
  "previous_week",
  "this_month",
  "previous_month",
  "last_3_months",
  "this_quarter",
  "previous_quarter",
  "this_year",
  "previous_year",
  "last_7_days",
  "last_30_days",
  "last_90_days",
] as const;
export type DashboardPeriodName = (typeof DASHBOARD_PERIODS)[number];
/** Both ends of a custom period are calendar days that belong to it. */
export type DashboardPeriod = DashboardPeriodName | { from: string; to: string };

export type DashboardMeasure = ReportMeasure;

/** The records one number is computed from. */
export interface DashboardQuery {
  module: string;
  criteria: Criteria | null;
  measure: DashboardMeasure;
  /** The date that puts a record into a period. */
  dateField: string;
}
export interface DashboardMonitorRow extends DashboardQuery {
  title: string;
}
export type DashboardOrder = ReportChartOrder;
export interface DashboardComponent extends DashboardQuery {
  /** Unique within its dashboard. */
  id: string;
  type: DashboardComponentType;
  title: string;
  /** A stored report whose conditions apply as they are at the time of viewing. */
  reportId: string | null;
  grouping: ReportGroup | null;
  order: DashboardOrder;
  /** The first groups only; null shows all of them. */
  limit: number | null;
  period: DashboardPeriod | null;
  /** Compare a KPI with the period before. */
  compare: boolean;
  /** Goal of a target meter; null while nobody has set one. */
  target: number | null;
  rows: readonly DashboardMonitorRow[];
  /** Columns of a cohort; `grouping` makes its rows. */
  breakdown?: ReportGroup;
  /** Horizontal measure of a quadrant; `measure` is the vertical one. */
  second?: DashboardMeasure;
  /** Twelfths of the width, and rows of the grid. */
  width: number;
  height: number;
}
export const MAX_DASHBOARD_COMPONENTS = 20;

export const DASHBOARD_ACCESS = ["private", "selected", "everyone"] as const;
export type DashboardAccess = (typeof DASHBOARD_ACCESS)[number];
export interface DashboardInput {
  name: string;
  description: string;
  /** Free text; an empty string means no folder. */
  folder: string;
  access: DashboardAccess;
  /** Only used with `selected`. */
  sharedUsers: readonly string[];
  sharedRoles: readonly string[];
  /** Replaces the period of every component while it is set. */
  period: DashboardPeriod | null;
  components: readonly DashboardComponent[];
}
export interface Dashboard extends DashboardInput {
  id: string;
  revision: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}
/** What one person did with a dashboard, ready-made ones included. */
export interface DashboardUserState {
  dashboardId: string;
  favorite: boolean;
  isDefault: boolean;
}

export interface DashboardPort {
  /** The dashboards this person may open. */
  list(ctx: OrgContext): Promise<DefinitionResult<readonly Dashboard[]>>;
  get(ctx: OrgContext, id: string): Promise<DefinitionResult<Dashboard>>;
  create(
    ctx: OrgContext,
    input: DashboardInput,
    options: CreateOptions,
  ): Promise<DefinitionResult<Dashboard>>;
  update(
    ctx: OrgContext,
    input: DashboardInput & { id: string },
    options: { expectedRevision: number },
  ): Promise<DefinitionResult<Dashboard>>;
  remove(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** Checks components without storing them, for the preview. */
  validateComponents(
    ctx: OrgContext,
    components: unknown,
  ): Promise<DefinitionResult<readonly DashboardComponent[]>>;
  states(ctx: OrgContext): Promise<DefinitionResult<readonly DashboardUserState[]>>;
  setFavorite(ctx: OrgContext, id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  /** The dashboard this person sees first; false goes back to the ready-made one. */
  setDefault(ctx: OrgContext, id: string, isDefault: boolean): Promise<DefinitionResult<null>>;
}

/** Internal repository; composition must expose the authorized port, never this raw store. */
export interface DashboardRepository {
  list(ctx: OrgContext): Promise<readonly Dashboard[]>;
  get(ctx: OrgContext, id: string): Promise<Dashboard | null>;
  getByIdempotencyKey(ctx: OrgContext, key: string): Promise<Dashboard | null>;
  create(ctx: OrgContext, input: DashboardInput, key: string): Promise<Dashboard>;
  update(
    ctx: OrgContext,
    input: DashboardInput & { id: string },
    revision: number,
  ): Promise<Dashboard>;
  remove(ctx: OrgContext, id: string): Promise<void>;
  states(ctx: OrgContext): Promise<readonly DashboardUserState[]>;
  setState(
    ctx: OrgContext,
    dashboardId: string,
    change: { favorite: boolean } | { isDefault: boolean },
  ): Promise<void>;
}
