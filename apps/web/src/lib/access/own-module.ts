import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { closesModule, isAppModule } from "@crm/core/apps/model";
import { organizationHasModule } from "@crm/core/records/made";
import { isMadeModule } from "@crm/core/records/made-modules";
import { notFound } from "next/navigation";

/**
 * Answers the address of a made module another organization has, or nobody, with a 404; the same
 * for one of an app that is not installed (ADR 0059).
 */
export async function requireOwnModule(ctx: OrgContext, module: string): Promise<void> {
  if (isMadeModule(module) && !(await organizationHasModule(ctx, module))) notFound();
  if (isAppModule(module) && closesModule((await getAccessSnapshot(ctx)).closedApps, module))
    notFound();
}

/**
 * What a settings list shows: rules and designs of the modules of an app that is not installed
 * keep, but have no row until it is installed (ADR 0059).
 */
export async function ofOpenModules<T extends { module: string | null }>(
  ctx: OrgContext,
  rows: Promise<readonly T[]>,
): Promise<T[]> {
  const { closedApps } = await getAccessSnapshot(ctx);
  return (await rows).filter(({ module }) => !module || !closesModule(closedApps, module));
}
