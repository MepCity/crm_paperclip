import type {
  Dashboard,
  DashboardComponent,
  DashboardInput,
  DashboardPeriod,
  DayRange,
} from "@crm/core/dashboards";
import type { DefinitionResult, ReportAggregateFunction } from "@crm/core/definitions";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { ValueUser } from "@/components/records/criteria/value-input";
import type { ReportGrouping, ReportResult } from "@/modules/reports/port";

export interface MeasureInfo {
  function: "count" | ReportAggregateFunction;
  /** Null for the record count. */
  field: FieldDefinition | null;
}
/** One bar, slice, point or line of a component. */
export interface DashboardPoint {
  /** Null: the records without a value. */
  key: string | null;
  value: FieldValue;
  count: number;
  /** Null: no record of the group has a value, which is not zero. */
  amount: number | null;
}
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
export type ComponentResult =
  | (Computed & {
      state: "ready";
      module: string;
      measure: MeasureInfo;
      grouping: ReportGrouping | null;
      points: readonly DashboardPoint[];
      /** Over every matching record, also those of groups that are not shown. */
      count: number;
      amount: number | null;
      /** Groups left out by "first N"; `amount` only where a sum of them means something. */
      rest: { groups: number; count: number; amount: number | null } | null;
      previous: { range: DayRange; amount: number | null; count: number } | null;
    })
  | (Computed & { state: "monitor"; months: readonly string[]; lines: readonly MonitorLine[] })
  | {
      id: string;
      state: "unavailable";
      /** `restricted`: it needs a field this person may not see. */
      reason: "forbidden" | "restricted" | "reportMissing" | "failed";
    };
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
  /** Line of a monitor. */
  row?: number;
  /** The period a KPI is compared with. */
  previous?: boolean;
  period?: DashboardPeriod | null;
}

export interface ShareSubjects {
  users: readonly { id: string; name: string }[];
  roles: readonly { id: string; name: string }[];
}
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
