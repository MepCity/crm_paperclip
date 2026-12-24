import { type OrgContext, userNameMap } from "@crm/core";
import { offeredFields } from "@crm/core/apps";
import { actionProfiles } from "@crm/core/custom-actions";
import { isFunctionAdmin } from "@crm/core/functions";
import { enabledKiosks } from "@crm/core/kiosks";
import { notFound } from "next/navigation";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { buttonFunctions } from "@/lib/functions";
import { getUiComponents } from "@/lib/ui-components";
import { getWebTabs } from "@/lib/web-tabs";
import type { ActionSettingsData, ButtonSettingsData } from "@/modules/custom-actions/port";
import { defaultLayoutRow } from "@/modules/settings-modules/layouts-model";
import { requireSettingsModule } from "@/modules/settings-modules/require-module";
import { addressFieldsOf, layoutsOf } from "@/server/custom-actions/service";

/** The gate of the settings of one module: the same as for its fields. */
export async function requireModuleSettings(orgSlug: string, segment: string) {
  const ctx = await requireModuleConfiguration(orgSlug, decodeURIComponent(segment));
  const module = await requireSettingsModule(ctx, segment);
  if (!(await getCustomizationService(ctx).prepare()).capabilities(module).fields) notFound();
  return { ctx, module };
}

export async function loadActionSettings(
  ctx: OrgContext,
  module: string,
): Promise<ActionSettingsData> {
  const [fields, profiles, names] = await Promise.all([
    addressFieldsOf(ctx.orgId, module).then((all) => offeredFields(ctx, module, all)),
    actionProfiles(ctx, module),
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

export async function loadButtonSettings(
  ctx: OrgContext,
  module: string,
): Promise<ButtonSettingsData> {
  const [data, layouts, tabs, kiosks, functions, components] = await Promise.all([
    loadActionSettings(ctx, module),
    layoutsOf(ctx.orgId, module),
    getWebTabs().list(ctx),
    enabledKiosks(ctx),
    isFunctionAdmin(ctx).then((admin) => (admin ? buttonFunctions.choices(ctx) : null)),
    getUiComponents().choices(ctx),
  ]);
  // Named as on the Layouts page.
  const label = (layout: (typeof layouts)[number]) =>
    layout.isDefault ? defaultLayoutRow().name : layout.label;
  return {
    ...data,
    layouts: layouts.map((layout) => ({ id: layout.id, label: label(layout) })),
    webTabs: tabs.map(({ id, name }) => ({ id, name })),
    kiosks: kiosks.filter((kiosk) => !kiosk.module || kiosk.module === module),
    functions,
    components,
  };
}
