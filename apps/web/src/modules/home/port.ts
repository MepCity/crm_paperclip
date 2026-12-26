import type { CanvasView } from "@crm/core/canvas/model";
import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards/types";
import type { HomeActivityKind } from "@crm/core/home-pages/model";
import type { SortSpec } from "@crm/core/records";
import type { RecordAccess } from "@/lib/access";
import type { ComponentResult } from "@/modules/analytics/port";
import type { TestResult } from "@/modules/developer/query-result";
import type { ReportResult } from "@/modules/reports/port";

/** Records on one page of a list until the person chooses another size, and of a report. */
export const HOME_ROWS = 10;
/** Overdue ones, and as many of the period, of each kind of open activity. */
export const HOME_ACTIVITY_ROWS = 100;

/**
 * Of each kind of activity: its module, name and start, what the list always tells, what it tells
 * until the person chooses, and the field of the record it belongs to.
 */
export const HOME_ACTIVITY_FIELDS = {
  tasks: {
    module: "Tasks",
    name: "Subject",
    start: "Due_Date",
    required: ["What_Id"],
    standard: ["Status", "Priority", "Who_Id"],
    related: "What_Id",
  },
  meetings: {
    module: "Events",
    name: "Event_Title",
    start: "Start_DateTime",
    required: ["End_DateTime", "What_Id"],
    standard: ["Who_Id"],
    related: "What_Id",
  },
  appointments: {
    module: "Appointments__s",
    name: "Appointment_Name",
    start: "Appointment_Start_Time",
    required: ["Appointment_For"],
    standard: ["Service_Name", "Location"],
    related: "Appointment_For",
  },
  calls: {
    module: "Calls",
    name: "Subject",
    start: "Call_Start_Time",
    required: ["What_Id"],
    standard: ["Call_Type", "Call_Duration", "Who_Id"],
    related: "What_Id",
  },
} as const satisfies Record<
  HomeActivityKind,
  {
    module: string;
    name: string;
    start: string;
    required: readonly string[];
    standard: readonly string[];
    related: string;
  }
>;

/** What the person may do with each record, where that is less than their profile lets them. */
export type HomeAccess = Readonly<Record<string, RecordAccess>>;
/** The page and the order a person looks at one list in. */
export interface HomeListState {
  page: number;
  sort: SortSpec | null;
}

export interface HomeActivity {
  kind: HomeActivityKind;
  id: string;
  /** The start as an instant; of a task its day. Null when the person may not see it. */
  at: number | null;
  late: boolean;
  allDay: boolean;
}

/** What one component shows to the person who looks. */
export type HomeResult =
  | {
      state: "dashboard";
      /** Null: the pipeline, which belongs to no dashboard. */
      dashboardId: string | null;
      period: DashboardPeriod | null;
      component: DashboardComponent;
      result: ComponentResult;
    }
  | {
      state: "records";
      canvas?: CanvasView;
      viewId: string;
      name: string;
      systemDefined: boolean;
      table: ReportResult;
      page: number;
      perPage: number;
      /** The column that opens the record; the first one when the name is not shown. */
      nameField: string | null;
      /** The completed tasks among the rows, also while no column says so. */
      done: readonly string[];
      /** The fields the list can be sorted by. */
      sortable: readonly { apiName: string; label: string }[];
      access: HomeAccess;
    }
  | { state: "report"; table: ReportResult }
  | {
      state: "activities";
      lists: readonly { id: HomeActivityKind; table: ReportResult }[];
      /** All of them by their time. */
      items: readonly HomeActivity[];
      /** There are more than the first ones of a kind that are listed. */
      cut: boolean;
      access: HomeAccess;
    }
  | { state: "query"; result: TestResult }
  | { state: "widget"; widgetId: string; title: string }
  | { state: "kiosk"; title: string; description: string }
  | { state: "unavailable"; reason: "forbidden" | "missing" | "failed" };
export type HomeResults = Readonly<Record<string, HomeResult>>;

/** Everything this person can put on a page. */
export interface HomeChoices {
  dashboards: readonly {
    id: string;
    name: string;
    components: readonly { id: string; title: string }[];
  }[];
  modules: readonly {
    apiName: string;
    designs?: readonly {
      id: string;
      name: string;
      readyKey: string | null;
      listStyle: CanvasView["listStyle"];
    }[];
    views: readonly { id: string; name: string; systemDefined: boolean; isDefault?: boolean }[];
  }[];
  reports: readonly { id: string; name: string; readyMade: boolean }[];
  widgets?: readonly { id: string; name: string }[];
  queries?: readonly { id: string; name: string }[];
  kiosks: readonly { id: string; title: string }[];
}
