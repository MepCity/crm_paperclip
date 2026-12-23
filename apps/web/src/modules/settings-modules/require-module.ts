import type { OrgContext } from "@crm/core";
import { isMadeModule } from "@crm/core/records/made-modules";
import { notFound } from "next/navigation";
import { requireOwnModule } from "@/lib/access/own-module";
import { isAllowedSettingsModule } from "./fields-model";

/** The module a configuration page is about; a 404 for one the organization does not have. */
export async function requireSettingsModule(ctx: OrgContext, segment: string): Promise<string> {
  const name = decodeURIComponent(segment);
  if (!isMadeModule(name) && !isAllowedSettingsModule(name)) notFound();
  await requireOwnModule(ctx, name);
  return name;
}
