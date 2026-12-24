import type { ReportRelation } from "../definitions/report-relations";
import type {
  CreateOptions,
  DefinitionResult,
  ReportChartOrder,
  ReportDateUnit,
  ReportGroup,
  ReportMeasure,
  StoredDateUnit,
} from "../definitions/types";
import type { Criteria, FieldDefinition } from "../records/contract";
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
  /** Two groupings against each other, in colours that say how large each number is. */
  "heatmap",
  /** How many records of one module led to records of others. */
  "conversion",
  /** Two measures against each other. */
  "quadrant",
  /** Two measures over four nested areas, from the best to the worst. */
  "zone",
  /** People, roles, periods or picklist values side by side. */
  "comparator",
  /** How records moved through the values of a picklist. */
  "stage",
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
  "last_2_months",
  "last_3_months",
  "last_4_months",
  "last_5_months",
  "last_6_months",
  "last_12_months",
  "this_quarter",
  "previous_quarter",
  "this_year",
  "previous_year",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "last_365_days",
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

/** Looks a kind of component is offered in; the first one is the default. */
export const DASHBOARD_STYLES = {
  cohort: ["basic", "standard", "advanced"],
  quadrant: ["standard", "advanced"],
  zone: ["standard", "advanced"],
  comparator: ["elegant", "sport", "classic"],
  stage: ["basic", "advanced", "table", "stacked"],
  conversion: ["standard", "compact", "segment", "classic", "path"],
  target: ["dial", "bar"],
} as const;
export type DashboardStyle = (typeof DASHBOARD_STYLES)[keyof typeof DASHBOARD_STYLES][number];
export const stylesOf = (type: DashboardComponentType): readonly DashboardStyle[] =>
  Object.hasOwn(DASHBOARD_STYLES, type)
    ? DASHBOARD_STYLES[type as keyof typeof DASHBOARD_STYLES]
    : [];

export const SHORT_UNITS = ["K", "M", "B", "L", "C"] as const;
/** Large numbers in thousands, millions, billions, lakhs or crores. */
export interface DashboardShortNumbers {
  unit: (typeof SHORT_UNITS)[number];
  decimals: number;
  /** Which measures, by their place in the component; the first one is 0. */
  measures: readonly number[];
}
/** Group values that count as one. Values in no category stay on their own. */
export type DashboardCategory =
  | { name: string; values: readonly string[] }
  /** A number belongs to it from `from` up to, but not including, `to`. */
  | { name: string; from: number | null; to: number | null };
/** How long a record took from one date to another, as the columns of a cohort. */
export interface DashboardElapsed {
  from: string;
  to: string;
  unit: StoredDateUnit;
  first: number;
  last: number;
}
/** Another number over the module of the component, with conditions of its own. */
export interface DashboardMetric {
  measure: DashboardMeasure;
  criteria: Criteria | null;
}
/** What a comparator puts side by side. */
export type DashboardComparison =
  | { by: "users"; values: readonly string[] }
  | { by: "roles"; values: readonly string[] }
  /** Values of a picklist of the component's module. */
  | { by: "picklist"; field: string; values: readonly string[] }
  /** A day of each period, so that the periods follow a changed fiscal year. */
  | { by: "time"; unit: ReportDateUnit; values: readonly string[] }
  | { by: "custom"; values: readonly { from: string; to: string }[] };
export interface DashboardStages {
  field: string;
  won: readonly string[];
  lost: readonly string[];
  /** Days a record may stay in a stage before it counts as late. */
  days: number;
  /** Stages with a limit of their own. */
  eachDays?: Readonly<Record<string, number>>;
}
/** One module further on, through a lookup of the module before it (`to`) or back to it (`from`). */
export interface DashboardConversionLink {
  module: string;
  field: string;
  direction: "to" | "from";
}
/**
 * A later stage counts the records of the component's own module that reached it: those of the
 * stage before that lead to a record at the end of `path` which meets `criteria`.
 */
export interface DashboardConversionStage {
  name: string;
  /** From the module of the component to the one whose records decide. */
  path: readonly DashboardConversionLink[];
  criteria: Criteria | null;
}
export interface DashboardConversion {
  /** Name of the first stage, which every record of the component belongs to. */
  first: string;
  stages: readonly DashboardConversionStage[];
}
export const MAX_CONVERSION_STAGES = 5;
/** What people who look at the dashboard may narrow a component by. */
export interface DashboardComponentFilter {
  fields: readonly string[];
  /** Conditions kept for everybody. */
  criteria: Criteria | null;
}
/** Fields people can narrow a component by while looking at it. */
export const isFilterField = (field: FieldDefinition | undefined): boolean =>
  field !== undefined &&
  ["date", "datetime", "ownerlookup", "picklist", "boolean"].includes(field.dataType);
/**
 * What people who look at a dashboard may narrow all of it by. A component is narrowed when every
 * number in it comes from the module; without a module, when all its modules have the fields.
 */
export interface DashboardWideFilter {
  module: string | null;
  fields: readonly string[];
}
/** The fields a filter without a module can offer: every module has them. */
export const SHARED_FILTER_FIELDS = ["Created_Time", "Modified_Time", "Owner"] as const;
/** Fields a whole dashboard can be narrowed by. */
export const isWideFilterField = (field: FieldDefinition | undefined): boolean =>
  isFilterField(field) || field?.dataType === "multiselectpicklist";
export const MAX_WIDE_FILTER_FIELDS = 5;
export const MAX_COMPONENT_CRITERIA = 10;
export const MAX_FILTER_FIELDS = 2;
export const COHORT_PERIODS = 10;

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
  /** Compare a KPI, or every row of a table, with the period before. */
  compare: boolean;
  /** Goal of a target meter; null while nobody has set one. */
  target: number | null;
  rows: readonly DashboardMonitorRow[];
  style?: DashboardStyle;
  /** Columns of a heat map or of a cohort made before `elapsed`, or the parts of stacked bars. */
  breakdown?: ReportGroup;
  elapsed?: DashboardElapsed;
  /** Second number of every cell of a cohort. */
  against?: DashboardMetric;
  /** More columns of an advanced cohort. */
  metrics?: readonly DashboardMetric[];
  /** Horizontal measure of a quadrant or zone; `measure` is the vertical one. */
  second?: DashboardMeasure;
  /** Decides how large the points of an advanced quadrant or zone are. */
  size?: DashboardMeasure;
  /** Borders on both axes: one for a quadrant, three for a zone. Absent: equal parts. */
  borders?: { x: readonly number[]; y: readonly number[] };
  /** Measures where less is better: `x` and `y` of a zone, `y` of an anomaly detector. */
  lessIsBetter?: readonly ("x" | "y")[];
  categories?: readonly DashboardCategory[];
  /** An anomaly detector judges the ratio of its measure to this one. */
  ratio?: DashboardQuery;
  /** One line per group in an anomaly detector. */
  split?: ReportGroup;
  comparison?: DashboardComparison;
  stages?: DashboardStages;
  conversion?: DashboardConversion;
  /** Modules joined to the one of the component, as in a report. */
  related?: readonly ReportRelation[];
  /** Counts something this CRM does not record yet; shown without a number. */
  pending?: true;
  short?: DashboardShortNumbers;
  filter?: DashboardComponentFilter;
  /** Twelfths of the width, and rows of the grid. */
  width: number;
  height: number;
}
/** Every module a component reads. */
export const componentModules = ({
  module,
  rows,
  ratio,
  related = [],
  conversion,
}: DashboardComponent): string[] => [
  ...new Set([
    ...(rows.length ? rows.map((row) => row.module) : [module]),
    ...(ratio ? [ratio.module] : []),
    ...related.map((relation) => relation.module),
    ...(conversion?.stages ?? []).flatMap(({ path }) => path.map((link) => link.module)),
  ]),
];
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
  /** Absent: the dashboard cannot be narrowed as a whole. */
  filter?: DashboardWideFilter | undefined;
}
export interface Dashboard extends DashboardInput {
  id: string;
  revision: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}
/** Days in which something deleted can be taken back. */
export const DASHBOARD_TRASH_DAYS = 30;
export interface DeletedDashboard {
  dashboard: Dashboard;
  /** Null for what was deleted before this was kept. */
  deletedBy: string | null;
  deletedAt: string;
}
export interface DeletedDashboardComponent {
  id: string;
  dashboardId: string;
  component: DashboardComponent;
  deletedBy: string;
  deletedAt: string;
}
export interface DashboardTrash {
  dashboards: readonly DeletedDashboard[];
  components: readonly DeletedDashboardComponent[];
}
/** The key under which a ready-made dashboard is stored once somebody changes it. */
const READY_KEY = "ready:";
export const readyKey = (id: string) => `${READY_KEY}${id}`;
export const isReadyKey = (key: string) => key.startsWith(READY_KEY);
/** What one person did with a dashboard, ready-made ones included. */
export interface DashboardUserState {
  dashboardId: string;
  favorite: boolean;
  isDefault: boolean;
  /** Narrows the dashboard whenever this person opens it. */
  filter?: Criteria;
  /** When this person opened it last. */
  viewedAt?: string;
  /** Components of it this person marked. */
  favoriteComponents?: readonly string[];
}

export interface DashboardPort {
  /**
   * The dashboards this person may open. The ready-made ones come first and keep their fixed ids;
   * until somebody changes one, its revision is 0. Nobody owns them, and everybody sees them.
   */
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
    /** `moved`: a component that went to another dashboard and is not deleted with this change. */
    options: { expectedRevision: number; moved?: string },
  ): Promise<DefinitionResult<Dashboard>>;
  remove(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** What was deleted in the last days and this person may take back. */
  trash(ctx: OrgContext): Promise<DefinitionResult<DashboardTrash>>;
  restore(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** Puts a deleted component at the end of its dashboard. */
  restoreComponent(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** Removes something deleted for good. */
  purge(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  purgeComponent(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** Checks components without storing them, for the preview. */
  validateComponents(
    ctx: OrgContext,
    components: unknown,
  ): Promise<DefinitionResult<readonly DashboardComponent[]>>;
  /** Checks what somebody wants to narrow a dashboard by against what its filter offers. */
  validateFilter(
    ctx: OrgContext,
    filter: DashboardWideFilter,
    criteria: unknown,
  ): Promise<DefinitionResult<Criteria>>;
  states(ctx: OrgContext): Promise<DefinitionResult<readonly DashboardUserState[]>>;
  setFavorite(ctx: OrgContext, id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  setFavoriteComponent(
    ctx: OrgContext,
    id: string,
    componentId: string,
    favorite: boolean,
  ): Promise<DefinitionResult<null>>;
  /** Remembers that this person opened the dashboard now. */
  setViewed(ctx: OrgContext, id: string): Promise<DefinitionResult<null>>;
  /** The dashboard this person sees first; false goes back to the ready-made one. */
  setDefault(ctx: OrgContext, id: string, isDefault: boolean): Promise<DefinitionResult<null>>;
  /** Keeps a filter for this person only; null forgets it. */
  setFilter(ctx: OrgContext, id: string, criteria: unknown): Promise<DefinitionResult<null>>;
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
    /** Components this change deletes, or the deleted one it takes back. */
    trash?: { deleted: readonly DashboardComponent[] } | { restored: string },
  ): Promise<Dashboard>;
  remove(ctx: OrgContext, id: string): Promise<void>;
  /** Removes for good what was deleted before the last days. */
  clean(ctx: OrgContext, days: number): Promise<void>;
  /** Everything deleted in the last days. */
  trash(
    ctx: OrgContext,
    days: number,
  ): Promise<{
    /** `key` tells the ready-made ones. */
    dashboards: readonly (DeletedDashboard & { key: string })[];
    components: readonly DeletedDashboardComponent[];
  }>;
  restore(ctx: OrgContext, id: string): Promise<void>;
  /** A ready-made one is only not offered any longer: without its row it would come back. */
  purge(ctx: OrgContext, id: string, days: number): Promise<void>;
  purgeComponent(ctx: OrgContext, id: string): Promise<void>;
  states(ctx: OrgContext): Promise<readonly DashboardUserState[]>;
  setState(
    ctx: OrgContext,
    dashboardId: string,
    change:
      | { favorite: boolean }
      | { isDefault: boolean }
      | { filter: Criteria | null }
      | { viewed: true }
      | { favoriteComponents: readonly string[] },
  ): Promise<void>;
}
