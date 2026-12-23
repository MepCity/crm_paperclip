import type {
  Dashboard,
  DashboardComponent,
  DashboardInput,
  DashboardPeriod,
  DayRange,
} from "@crm/core/dashboards";
import type { DefinitionResult, ReportDateUnit } from "@crm/core/definitions";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { ValueUser } from "@/components/records/criteria/value-input";
import type {
  ChartPoint,
  ChartRest,
  MeasureInfo,
  ReportGrouping,
  ReportRelationInfo,
  ReportResult,
} from "@/modules/reports/port";
import type { ExpectedBand } from "./anomaly";

export type { ChartPoint as DashboardPoint, MeasureInfo } from "@/modules/reports/port";

interface Computed {
  id: string;
  /** Every amount is in the organization's currency; null when no money is shown. */
  currency: string | null;
  /** The days that were counted; null when no period applies. */
  range: DayRange | null;
  ownerNames: Readonly<Record<string, string>>;
}
export interface MonitorLine {
  title: string;
  module: string;
  measure: MeasureInfo;
  /** One per month of the result; null: a month without a value. */
  amounts: readonly (number | null)[];
  /** The line needs records or fields this person may not see. */
  hidden: boolean;
}
export interface CohortColumn {
  key: string | null;
  value: FieldValue;
  /** Periods since the row's own one. */
  offset?: number;
}
export interface CohortRow extends ChartPoint {
  /** One per column; null: no record belongs to both. */
  cells: readonly ({ key: string | null; count: number; amount: number | null } | null)[];
}
export type ComponentResult =
  | (Computed & {
      state: "ready";
      module: string;
      measure: MeasureInfo;
      grouping: ReportGrouping | null;
      points: readonly ChartPoint[];
      /** Over every matching record, also those of groups that are not shown. */
      count: number;
      amount: number | null;
      rest: ChartRest | null;
      /** Names the fields of joined modules; set for the chart of a report. */
      relations?: readonly ReportRelationInfo[];
      /** Horizontal values of a quadrant, one per point. */
      second?: { measure: MeasureInfo; amounts: readonly (number | null)[] };
      /** What an anomaly detector expected, one per point. */
      bands?: readonly (ExpectedBand | null)[];
      previous: { range: DayRange; amount: number | null; count: number } | null;
    })
  | (Computed & {
      state: "cohort";
      module: string;
      measure: MeasureInfo;
      grouping: ReportGrouping;
      breakdown: ReportGrouping;
      /** Set when the columns count periods since the row's own one, not calendar periods. */
      elapsed: ReportDateUnit | null;
      columns: readonly CohortColumn[];
      rows: readonly CohortRow[];
      /** Per column over every row; null where such a number would mix different periods. */
      totals: readonly (number | null)[] | null;
      hiddenColumns: number;
      count: number;
      amount: number | null;
      rest: ChartRest | null;
    })
  | (Computed & { state: "monitor"; months: readonly string[]; lines: readonly MonitorLine[] })
  | {
      id: string;
      state: "unavailable";
      /** `restricted`: it needs a field this person may not see. */
      reason: "forbidden" | "restricted" | "reportMissing" | "failed";
    };
export type CohortResult = Extract<ComponentResult, { state: "cohort" }>;
export type ReadyResult = Extract<ComponentResult, { state: "ready" }>;

export interface DashboardRun {
  results: readonly ComponentResult[];
  updatedAt: string;
}

export type DashboardScope = "everyone" | "selected" | "private";
/** One line of the dashboard list, for the person who asks. */
export interface DashboardListItem {
  id: string;
  name: string;
  folder: string;
  access: DashboardScope;
  /** Null: the ready-made dashboard. */
  createdBy: { id: string; name: string } | null;
  favorite: boolean;
  isDefault: boolean;
  canEdit: boolean;
}
/** The definition as the screen shows it; ready-made ones have no revision. */
export type DashboardView = DashboardInput & { id: string; revision: number | null };

/** Which records of a component to list. */
export interface RecordsRequest {
  component: string;
  /** Undefined: all of them. Null: the records without a value. */
  group?: string | null;
  /** Column of a cohort; null: the records without a value there. */
  breakdown?: string | null;
  /** Line of a monitor. */
  row?: number;
  /** The period a KPI is compared with. */
  previous?: boolean;
  period?: DashboardPeriod | null;
}

export type { ShareSubjects } from "@/lib/share-subjects";
export interface ReportSourceOption {
  id: string;
  name: string;
  module: string;
}

export interface DashboardActions {
  /** Undefined `period`: the one stored with the dashboard. */
  run(
    id: string,
    period?: DashboardPeriod | null,
    componentId?: string,
  ): Promise<DefinitionResult<DashboardRun>>;
  preview(
    components: readonly DashboardComponent[],
    period: DashboardPeriod | null,
  ): Promise<DefinitionResult<DashboardRun>>;
  export(id: string, period?: DashboardPeriod | null): Promise<DefinitionResult<DashboardRun>>;
  fields(
    module: string,
  ): Promise<DefinitionResult<{ fields: readonly FieldDefinition[]; users: readonly ValueUser[] }>>;
  save(
    input: DashboardInput,
    options: { idempotencyKey: string } | { id: string; expectedRevision: number },
  ): Promise<DefinitionResult<Dashboard>>;
  remove(id: string): Promise<DefinitionResult<null>>;
  clone(id: string, name: string): Promise<DefinitionResult<Dashboard>>;
  favorite(id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  setDefault(id: string, isDefault: boolean): Promise<DefinitionResult<null>>;
}

export type RecordsResult = ReportResult;
