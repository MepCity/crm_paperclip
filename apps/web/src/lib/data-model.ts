import type { OrgContext } from "@crm/core";
import { closedModules } from "@crm/core/access";
import { offeredFields } from "@crm/core/apps";
import {
  fixtureCustomizationPort,
  fixtureHistoryMetadata,
  fixtureStageHistoryMetadata,
} from "@crm/core/records/fixture/metadata-projection";
import { getMadeModules } from "@/lib/made-modules";
import { type ModelModule, modelField } from "@/modules/data-model/model";
import { SETTINGS_MODULES } from "@/modules/settings-modules/fields-model";
import { requireActionPermission } from "./access/action-guard";

/** Entries that belong to records of the modules above and have no settings of their own. */
const HELPER_MODULES = [
  "Contact_Roles",
  "Campaign_Members",
  "DealHistory",
  "Notes",
  "Attachments",
  "Project_Milestones",
  "Project_Time_Logs",
];

/**
 * Every module of the organization with its fields, as the field settings show them: somebody who
 * may customize modules sees all of them, also those hidden from their own profile. No record is
 * read.
 */
export async function readDataModel(ctx: OrgContext): Promise<ModelModule[]> {
  await requireActionPermission(ctx, { admin: "moduleCustomization" });
  const closed = await closedModules(ctx);
  const made = (await getMadeModules(ctx).list()).filter(({ apiName }) => !closed.has(apiName));
  const hidden = new Set(made.filter((module) => module.hidden).map(({ apiName }) => apiName));
  const port = fixtureCustomizationPort();
  const definitions = await Promise.all(
    [
      ...Object.values(SETTINGS_MODULES).filter((module) => !closed.has(module)),
      ...made.map(({ apiName }) => apiName),
      ...HELPER_MODULES.filter((module) => !closed.has(module)),
    ].map(async (apiName) => {
      const { fields } = await port.readEffective(ctx.orgId, apiName);
      return { apiName, fields: await offeredFields(ctx, apiName, fields) };
    }),
  );
  const parents = new Map(definitions.map(({ apiName, fields }) => [apiName, fields]));
  const deals = parents.get("Deals");
  return [
    ...definitions.map(({ apiName, fields }) => {
      if (apiName === "DealHistory" && deals) {
        const metadata = fixtureStageHistoryMetadata(deals);
        return { apiName, fields: metadata.fields.map(modelField) };
      }
      return {
        apiName,
        fields: fields
          .filter(({ lifecycle }) => lifecycle === "active")
          .map((field) => modelField({ ...field, custom: !field.id.startsWith("field:") })),
        ...(hidden.has(apiName) ? { hidden: true as const } : {}),
      };
    }),
    ...fixtureHistoryMetadata(ctx.orgId, parents).map((metadata) => ({
      apiName: metadata.apiName,
      label: metadata.pluralLabel,
      fields: metadata.fields.map(modelField),
    })),
  ];
}
