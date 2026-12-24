import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { HomeChoices } from "@/modules/home/port";
import { getModuleScreens } from "@/modules/registry";
import { permissionAllows } from "./access/route-permission";
import { findDashboard, listDashboards } from "./dashboards/dashboards";
import { listReportItems } from "./definitions/reports";
import { getKioskRunner } from "./kiosks";
import { getMadeModules } from "./made-modules";
import { getRecordService } from "./records";

/** What `ctx` can put on a home page: only what they may open themselves. */
export async function homeChoices(ctx: OrgContext): Promise<HomeChoices> {
  const snapshot = await getAccessSnapshot(ctx);
  const service = getRecordService(ctx);
  const mayOpen = (feature: "analytics" | "reports") =>
    permissionAllows(snapshot, { feature, action: "view" });
  const names = [
    ...getModuleScreens().map(({ apiName }) => apiName as string),
    ...(await getMadeModules(ctx).list()).map(({ apiName }) => apiName),
  ].filter((module) => permissionAllows(snapshot, { module, action: "view" }));
  const [dashboards, modules, reports, kiosks] = await Promise.all([
    mayOpen("analytics")
      ? listDashboards(ctx).then((list) =>
          Promise.all(list.map(({ id }) => findDashboard(ctx, id))),
        )
      : [],
    Promise.all(
      names.map(async (apiName) => ({
        apiName,
        views: (await service.listViews(apiName)).map(({ id, name, systemDefined }) => ({
          id,
          name,
          systemDefined,
        })),
      })),
    ),
    mayOpen("reports") ? listReportItems(ctx) : [],
    getKioskRunner().offered(ctx, { kind: "home" }),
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
      .map(({ id, name, systemFolder }) => ({ id, name, readyMade: systemFolder !== null })),
    kiosks: kiosks.map(({ id, title }) => ({ id, title })),
  };
}
