import { sql } from "drizzle-orm";
import { bumpAccessVersion } from "../access/seed";
import { rowsOf } from "../approvals/shared";
import { ForbiddenError, NotFoundError } from "../errors";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { APP_PARTS, APPS, type AppId, type InstalledApp, isApp } from "./model";
import { installedAppsIn, loadClosedApps } from "./store";

export * from "./model";

/** The installed apps, in the order of the menu. */
export async function installedApps(ctx: OrgContext): Promise<InstalledApp[]> {
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT app, installed_by, installed_at FROM installed_apps
        WHERE organization_id = ${ctx.orgId}`),
    ),
  );
  return APPS.flatMap((id) => {
    const row = rows.find(({ app }) => app === id);
    return row
      ? [
          {
            id,
            installedBy: String(row.installed_by),
            installedAt: new Date(String(row.installed_at)).toISOString(),
          },
        ]
      : [];
  });
}

/** For work without a signed-in person. */
export const appInstalled = (orgId: string, app: AppId): Promise<boolean> =>
  withOrg(systemOrgContext(orgId), async (tx) => (await installedAppsIn(tx, orgId)).has(app));

/** Whether work without a signed-in person may go on in this module. */
export async function moduleInstalled(orgId: string, module: string): Promise<boolean> {
  const app = APPS.find((id) => APP_PARTS[id].modules.includes(module));
  return !app || appInstalled(orgId, app);
}

/** The fields apps that are not installed have in a module of the CRM. */
export async function closedFields(ctx: OrgContext, module: string): Promise<Set<string>> {
  const { fields } = await withOrg(ctx, (tx) => loadClosedApps(tx, ctx.orgId));
  return new Set(fields.flatMap(([name, names]) => (name === module ? names : [])));
}

/**
 * The fields to offer where a module is set up: without those of apps that are not installed,
 * unless `used` — what is set up already — names one, which must stay readable there.
 */
export async function offeredFields<T extends { id: string; apiName: string }>(
  ctx: OrgContext,
  module: string,
  fields: readonly T[],
  used: unknown = null,
): Promise<T[]> {
  const closed = await closedFields(ctx, module);
  const text = closed.size ? JSON.stringify(used) : "";
  return fields.filter(
    ({ id, apiName }) =>
      !closed.has(apiName) || [id, apiName].some((name) => text.includes(JSON.stringify(name))),
  );
}

function appOf(ctx: OrgContext, app: string): AppId {
  if (ctx.role !== "admin") throw new ForbiddenError(undefined, "permission_denied");
  if (!isApp(app)) throw new NotFoundError();
  return app;
}

/** Answers whether anything changed. What the app held before is there again. */
export async function installApp(ctx: OrgContext, app: string): Promise<boolean> {
  const id = appOf(ctx, app);
  return withOrg(ctx, async (tx) => {
    const added = rowsOf(
      await tx.execute(sql`INSERT INTO installed_apps (organization_id, app, installed_by)
        VALUES (${ctx.orgId}, ${id}, ${ctx.userId}) ON CONFLICT DO NOTHING RETURNING app`),
    );
    if (added.length) await bumpAccessVersion(tx, ctx.orgId);
    return added.length > 0;
  });
}

/** Closes the app for everybody. No record and no setting is deleted. */
export async function removeApp(ctx: OrgContext, app: string): Promise<boolean> {
  const id = appOf(ctx, app);
  return withOrg(ctx, async (tx) => {
    const removed = rowsOf(
      await tx.execute(sql`DELETE FROM installed_apps
        WHERE organization_id = ${ctx.orgId} AND app = ${id} RETURNING app`),
    );
    if (removed.length) await bumpAccessVersion(tx, ctx.orgId);
    return removed.length > 0;
  });
}
