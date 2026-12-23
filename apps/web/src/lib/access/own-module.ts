import type { OrgContext } from "@crm/core";
import { organizationHasModule } from "@crm/core/records/made";
import { isMadeModule } from "@crm/core/records/made-modules";
import { notFound } from "next/navigation";

/** Answers the address of a made module another organization has, or nobody, with a 404. */
export async function requireOwnModule(ctx: OrgContext, module: string): Promise<void> {
  if (isMadeModule(module) && !(await organizationHasModule(ctx, module))) notFound();
}
