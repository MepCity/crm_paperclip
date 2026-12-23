import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards/types";
import type { ComponentResult } from "@/modules/analytics/port";
import type { ReportResult } from "@/modules/reports/port";

/** Shown at once in a component; the rest is behind its link. */
export const HOME_ROWS = 10;

/** What one component shows to the person who looks. */
export type HomeResult =
  | {
      state: "dashboard";
      /** Null: the pipeline, which belongs to no dashboard. */
      dashboardId: string | null;
      readyMade: boolean;
      period: DashboardPeriod | null;
      component: DashboardComponent;
      result: ComponentResult;
    }
  | {
      state: "records";
      viewId: string;
      name: string;
      systemDefined: boolean;
      table: ReportResult;
    }
  | { state: "report"; table: ReportResult }
  | {
      state: "activities";
      lists: readonly { id: "tasks" | "meetings" | "calls"; table: ReportResult }[];
    }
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
    views: readonly { id: string; name: string; systemDefined: boolean }[];
  }[];
  reports: readonly { id: string; name: string; readyMade: boolean }[];
  kiosks: readonly { id: string; title: string }[];
}
