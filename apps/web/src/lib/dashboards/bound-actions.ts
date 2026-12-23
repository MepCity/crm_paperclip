import type { DashboardActions } from "@/modules/analytics/port";
import {
  cloneDashboard,
  dashboardFields,
  dashboardFilterFields,
  deleteDashboard,
  exportDashboard,
  favoriteDashboard,
  previewComponents,
  runDashboard,
  saveDashboard,
  setDefaultDashboard,
} from "./actions";

/** Server actions bound to one organization, ready to hand to a client screen. */
export const dashboardActions = (orgSlug: string): DashboardActions => ({
  run: runDashboard.bind(null, orgSlug),
  preview: previewComponents.bind(null, orgSlug),
  export: exportDashboard.bind(null, orgSlug),
  fields: dashboardFields.bind(null, orgSlug),
  filterFields: dashboardFilterFields.bind(null, orgSlug),
  save: saveDashboard.bind(null, orgSlug),
  remove: deleteDashboard.bind(null, orgSlug),
  clone: cloneDashboard.bind(null, orgSlug),
  favorite: favoriteDashboard.bind(null, orgSlug),
  setDefault: setDefaultDashboard.bind(null, orgSlug),
});
