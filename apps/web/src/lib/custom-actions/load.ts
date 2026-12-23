import { type OrgContext, userNameMap } from "@crm/core";
import { actionProfiles } from "@crm/core/custom-actions";
import { notFound } from "next/navigation";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import type { ActionSettingsData } from "@/modules/custom-actions/port";
import { isAllowedSettingsModule } from "@/modules/settings-modules/fields-model";
import { addressFieldsOf } from "@/server/custom-actions/service";

/** The gate of the settings of one module: the same as for its fields. */
export async function requireModuleSettings(orgSlug: string, segment: string) {
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const module = decodeURIComponent(segment);
  if (!isAllowedSettingsModule(module)) notFound();
  if (!(await getCustomizationService(ctx).prepare()).capabilities(module).fields) notFound();
  return { ctx, module };
}

export async function loadActionSettings(
  ctx: OrgContext,
  module: string,
): Promise<ActionSettingsData> {
  const [fields, profiles, names] = await Promise.all([
    addressFieldsOf(ctx.orgId, module),
    actionProfiles(ctx),
    userNameMap(ctx),
  ]);
  return {
    // Fields of the organization keep the label it gave them, in every language.
    fields: fields.map(({ id, apiName, label }) => ({
      apiName,
      label,
      custom: !id.startsWith("field:"),
    })),
    profiles,
    names: Object.fromEntries(names),
  };
}
