import { listMembers, type OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { ModuleApiName } from "@crm/core/records";
import { madeModuleNames } from "@crm/core/records/made";
import { notFound } from "next/navigation";
import { getModuleEntries } from "@/modules/directory";
import { permissionAllows } from "./access/route-permission";
import { getRecordService } from "./records";
import { requireOrgContext } from "./session";

/** Names of everybody who may have made a design. */
export const designPeople = async (ctx: OrgContext): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await listMembers(ctx)).map(({ userId, name, email }) => [userId, name || email]),
  );

/** The modules somebody can design, each with its layout; those the person may not see are left out. */
export async function designLayouts(ctx: OrgContext) {
  const records = getRecordService(ctx);
  const names = [
    ...getModuleEntries().map(({ apiName }) => apiName),
    ...(await madeModuleNames(ctx)),
  ];
  const found = await Promise.all(
    names.map(async (apiName) => {
      try {
        const { layoutId } = await records.getModuleProjection(apiName as ModuleApiName);
        return [{ module: apiName as string, layoutId }];
      } catch {
        return [];
      }
    }),
  );
  return found.flat();
}

export async function canvasSettings(orgSlug: string) {
  const ctx = await requireOrgContext(orgSlug);
  const access = await getAccessSnapshot(ctx);
  const modules = permissionAllows(access, { admin: "moduleCustomization" });
  const home = permissionAllows(access, { admin: "customizeHome" });
  if (!modules && !home) notFound();
  return { ctx, modules, home };
}
