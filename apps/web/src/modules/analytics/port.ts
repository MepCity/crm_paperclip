import type {
  Dashboard,
  DashboardComponent,
  DashboardComponentType,
  DashboardInput,
  DashboardPeriod,
  DayRange,
} from "@crm/core/dashboards";
import type { DefinitionResult, ReportDateUnit } from "@crm/core/definitions";
import type { ReportRelationOption } from "@crm/core/definitions/report-relations";
import type { Criteria, FieldDefinition, FieldValue } from "@crm/core/records";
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
import type { StageSummary } from "./stages";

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
  /** How many periods the records took: 1 is the first day, week, … */
  duration?: number;
}
export interface CohortRow extends ChartPoint {
  /** One per column; null: no record belongs to both. */
  cells: readonly ({
    key: string | null;
    count: number;
    amount: number | null;
    /** The second number of the cell. */
    against?: number | null;
  } | null)[];
  against?: number | null;
  /** One per further measure. */
  metrics?: readonly (number | null)[];
}
/** One line of an anomaly detector with groups. */
export interface AnomalySeries {
  key: string | null;
  value: FieldValue;
  points: readonly ChartPoint[];
  bands: readonly (ExpectedBand | null)[];
}
export interface ComparedColumn {
  key: string;
  /** Name of a person or role; null when `field`, `unit` or `range` say it. */
  name: string | null;
  /** The name is that of a role. */
  role?: true;
  range?: DayRange;
}
export interface ComparedLine {
  title: string;
  module: string;
  measure: MeasureInfo;
  /** One per column. */
  cells: readonly { count: number; amount: number | null }[];
  /** The line needs records or fields this person may not see. */
  hidden: boolean;
}
export interface ConversionRow {
  key: string | null;
  value: FieldValue;
  /** Records that reached each stage, the first one included. */
  counts: readonly number[];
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
      /** Sizes of the points of an advanced quadrant or zone. */
      size?: { measure: MeasureInfo; amounts: readonly (number | null)[] };
      /** The amounts are the first measure divided by the second. */
      ratio?: readonly { module: string; measure: MeasureInfo }[];
      split?: ReportGrouping;
      series?: readonly AnomalySeries[];
      hiddenSeries?: number;
      /** What an anomaly detector expected, one per point. */
      bands?: readonly (ExpectedBand | null)[];
      previous: { range: DayRange; amount: number | null; count: number } | null;
      /** Of a table that is compared: the same groups in the period before, one per point. */
      before?: readonly (number | null)[];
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
      against?: MeasureInfo;
      metrics?: readonly MeasureInfo[];
      /** Records that took longer, ended first or have no end. */
      unplaced?: number;
      count: number;
      amount: number | null;
      rest: ChartRest | null;
    })
  | (Computed & {
      state: "monitor";
      /** First days of the columns. */
      months: readonly string[];
      /** Of a column; absent: a month. */
      unit?: ReportDateUnit;
      lines: readonly MonitorLine[];
    })
  | (Computed & {
      state: "comparator";
      by: "users" | "roles" | "picklist" | "time" | "custom";
      unit: ReportDateUnit | null;
      /** The picklist whose values are compared. */
      field: { module: string; field: FieldDefinition } | null;
      columns: readonly ComparedColumn[];
      lines: readonly ComparedLine[];
    })
  | (Computed & {
      state: "conversion";
      module: string;
      grouping: ReportGrouping | null;
      /** Names of the stages. */
      stages: readonly string[];
      /** Per value of the classification; without one a single line. */
      rows: readonly ConversionRow[];
      totals: readonly number[];
    })
  | (Computed & {
      state: "stage";
      module: string;
      field: FieldDefinition;
      summary: StageSummary;
    })
  | {
      id: string;
      state: "unavailable";
      /**
       * `restricted`: it needs a field this person may not see. `notYet`: this CRM does not record
       * what it counts.
       */
      reason: "forbidden" | "restricted" | "reportMissing" | "notYet" | "failed";
    };
export type CohortResult = Extract<ComponentResult, { state: "cohort" }>;
export type ComparatorResult = Extract<ComponentResult, { state: "comparator" }>;
export type ConversionResult = Extract<ComponentResult, { state: "conversion" }>;
export type StageResult = Extract<ComponentResult, { state: "stage" }>;
export type ReadyResult = Extract<ComponentResult, { state: "ready" }>;

export interface DashboardRun {
  results: readonly ComponentResult[];
  /** Components the filter of the dashboard cannot narrow; they show all their records. */
  unfiltered?: readonly string[];
  updatedAt: string;
}

export type DashboardScope = "everyone" | "selected" | "private";
/** One line of the dashboard list, for the person who asks. */
export interface DashboardListItem {
  id: string;
  name: string;
  folder: string;
  access: DashboardScope;
  description: string;
  /** Null: a ready-made dashboard. */
  createdBy: { id: string; name: string } | null;
  createdAt: string | null;
  /** Null: nobody has changed it. */
  updatedBy: { id: string; name: string } | null;
  updatedAt: string | null;
  /** When this person opened it last. */
  viewedAt: string | null;
  favorite: boolean;
  /** Components of it this person marked. */
  favoriteComponents: readonly string[];
  isDefault: boolean;
  canEdit: boolean;
}
/** The definition as the screen shows it; the ready-made one nobody changed has revision 0. */
export type DashboardView = DashboardInput & { id: string; revision: number };
/** What the filter of a dashboard offers to the person who looks. */
export interface WideFilterOffer {
  /** Names the fields; for a filter over every module, one that has them all. */
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
}

/** What a viewer narrows one component by for the moment. */
export interface ComponentFilterValue {
  criteria: Criteria | null;
  /** Of an anomaly detector: another duration. */
  period?: DashboardPeriod;
}
export type ComponentFilters = Readonly<Record<string, ComponentFilterValue>>;

/** Which records of a component to list. */
export interface RecordsRequest {
  component: string;
  /** Undefined: all of them. Null: the records without a value. */
  group?: string | null;
  /** Column of a cohort, line of an anomaly detector or part of a stage; null: without a value. */
  breakdown?: string | null;
  /** Line of a monitor or comparator. */
  row?: number;
  /** The period a KPI is compared with. */
  previous?: boolean;
  period?: DashboardPeriod | null;
  filter?: ComponentFilterValue;
  /** What the whole dashboard is narrowed by. */
  wide?: Criteria;
}

export type { ShareSubjects } from "@/lib/share-subjects";
export interface ReportSourceOption {
  id: string;
  name: string;
  module: string;
}

/** What was deleted, as the page that lists it needs it. */
export interface TrashList {
  dashboards: readonly {
    id: string;
    name: string;
    description: string;
    components: number;
    access: DashboardScope;
    deletedBy: string | null;
    daysLeft: number;
  }[];
  components: readonly {
    id: string;
    title: string;
    type: DashboardComponentType;
    dashboard: { id: string; name: string };
    deletedBy: string | null;
    daysLeft: number;
  }[];
}
export interface DashboardActions {
  /** Undefined `period`: the one stored with the dashboard. */
  run(
    id: string,
    period?: DashboardPeriod | null,
    componentId?: string,
    filters?: ComponentFilters,
    wide?: Criteria | null,
  ): Promise<DefinitionResult<DashboardRun>>;
  preview(
    components: readonly DashboardComponent[],
    period: DashboardPeriod | null,
  ): Promise<DefinitionResult<DashboardRun>>;
  export(
    id: string,
    period?: DashboardPeriod | null,
    componentId?: string,
    filters?: ComponentFilters,
    wide?: Criteria | null,
  ): Promise<DefinitionResult<DashboardRun>>;
  /** Puts a component on another dashboard and answers with the one it left. */
  moveComponent(id: string, componentId: string, to: string): Promise<DefinitionResult<Dashboard>>;
  /** Puts a component on the person's own home page. */
  addToHome(id: string, componentId: string): Promise<DefinitionResult<null>>;
  /** What the filter of one component offers to the person who looks. */
  filterFields(
    id: string,
    componentId: string,
  ): Promise<DefinitionResult<{ fields: readonly FieldDefinition[]; users: readonly ValueUser[] }>>;
  fields(
    module: string,
  ): Promise<DefinitionResult<{ fields: readonly FieldDefinition[]; users: readonly ValueUser[] }>>;
  /** Modules one lookup away from this one, for the stages of a funnel. */
  links(module: string): Promise<DefinitionResult<readonly ReportRelationOption[]>>;
  save(
    input: DashboardInput,
    options: { idempotencyKey: string } | { id: string; expectedRevision: number },
  ): Promise<DefinitionResult<Dashboard>>;
  remove(id: string): Promise<DefinitionResult<null>>;
  clone(id: string, name: string): Promise<DefinitionResult<Dashboard>>;
  rename(id: string, name: string): Promise<DefinitionResult<null>>;
  /** Takes a deleted dashboard or component back; it is found under the id of the trash. */
  restore(id: string): Promise<DefinitionResult<null>>;
  restoreComponent(id: string): Promise<DefinitionResult<null>>;
  purge(id: string): Promise<DefinitionResult<null>>;
  purgeComponent(id: string): Promise<DefinitionResult<null>>;
  favoriteComponent(
    id: string,
    componentId: string,
    favorite: boolean,
  ): Promise<DefinitionResult<null>>;
  wideFilterFields(id: string): Promise<DefinitionResult<WideFilterOffer>>;
  /** Keeps what this person narrows the dashboard by; null forgets it. */
  saveWideFilter(id: string, criteria: Criteria | null): Promise<DefinitionResult<null>>;
  favorite(id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  setDefault(id: string, isDefault: boolean): Promise<DefinitionResult<null>>;
}

export type RecordsResult = ReportResult;
