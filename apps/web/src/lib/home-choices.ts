import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { isFunctionAdmin } from "@crm/core/functions";
import { listQueries } from "@crm/core/queries";
import { getModuleEntries } from "@/modules/directory";
import type { HomeChoices } from "@/modules/home/port";
import { permissionAllows } from "./access/route-permission";
import { getCanvas } from "./canvas";
import { getWidgets } from "./client-code";
import { findDashboard, listDashboards } from "./dashboards/dashboards";
import { listReportItems } from "./definitions/reports";
import { getKioskRunner } from "./kiosks";
import { getMadeModules } from "./made-modules";
import { getRecordService } from "./records";

/** What `ctx` can put on a home page: only what they may open themselves. */
export async function homeChoices(ctx: OrgContext, canvas = false): Promise<HomeChoices> {
  const [snapshot, made] = await Promise.all([getAccessSnapshot(ctx), getMadeModules(ctx).list()]);
  const service = getRecordService(ctx);
  const mayOpen = (feature: "analytics" | "reports") =>
    permissionAllows(snapshot, { feature, action: "view" });
  const names = [
    ...getModuleEntries().map(({ apiName }) => apiName as string),
    ...made.map(({ apiName }) => apiName),
  ].filter((module) => permissionAllows(snapshot, { module, action: "view" }));
  const [dashboards, modules, reports, kiosks, widgets, queries] = await Promise.all([
    mayOpen("analytics")
      ? listDashboards(ctx).then((list) =>
          Promise.all(list.map(({ id }) => findDashboard(ctx, id))),
        )
      : [],
    Promise.all(
      names.map(async (apiName) => {
        const [views, designs] = await Promise.all([
          service.listViews(apiName),
          canvas ? getCanvas().listDesigns(ctx, apiName) : [],
        ]);
        return {
          apiName,
          views: views.map(({ id, name, systemDefined, isDefault }) => ({
            id,
            name,
            systemDefined,
            isDefault,
          })),
          ...(canvas
            ? {
                designs: designs.map(({ id, name, readyKey, listStyle }) => ({
                  id,
                  name,
                  readyKey,
                  listStyle,
                })),
              }
            : {}),
        };
      }),
    ),
    mayOpen("reports") ? listReportItems(ctx) : [],
    getKioskRunner().offered(ctx, { kind: "home" }),
    canvas ? getWidgets().offered(ctx, null) : [],
    canvas ? isFunctionAdmin(ctx).then((allowed) => (allowed ? listQueries(ctx) : [])) : [],
  ]);
  return {
    dashboards: dashboards.flatMap((found) =>
      found?.components.length
        ? [
            {
              id: found.id,
              name: found.name,
              components: found.components.map(({ id, title }) => ({ id, title })),
            },
          ]
        : [],
    ),
    modules: modules.filter(({ views }) => views.length),
    reports: reports
      .filter(({ deleted, offList }) => !deleted && !offList)
      .map(({ id, name, ready }) => ({ id, name, readyMade: ready?.name === true })),
    ...(canvas
      ? {
          widgets: widgets.map(({ id, name }) => ({ id, name })),
          queries: queries.map(({ id, name }) => ({ id, name })),
        }
      : {}),
    kiosks: kiosks.map(({ id, title }) => ({ id, title })),
  };
}
