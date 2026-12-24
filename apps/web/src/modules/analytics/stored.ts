import type { DashboardInput } from "@crm/core/dashboards/types";

/** The stored part of a dashboard, without its identity. */
export const toInput = (view: DashboardInput): DashboardInput => ({
  name: view.name,
  description: view.description,
  folder: view.folder,
  access: view.access,
  sharedUsers: view.sharedUsers,
  sharedRoles: view.sharedRoles,
  period: view.period,
  components: view.components,
  ...(view.filter ? { filter: view.filter } : {}),
});
