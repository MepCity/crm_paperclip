import { listMembers, type OrgContext } from "@crm/core";
import { closedFields } from "@crm/core/apps";
import { healthSettings } from "@crm/core/compliance";
import { type EffectiveModuleDefinition, schemaRevision } from "@crm/core/customization";
import { type GlobalSets, STATE_SET, setOptions } from "@crm/core/customization/global-sets";
import {
  canRollUp,
  isSubform,
  lookupTargetModules,
  NO_ROLLUP_MODULES,
  rollupDependents,
} from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { madeModuleNames } from "@crm/core/records/made";
import type { SetChoice } from "../global-sets/set-draft";
import { columnField, type RelatedModule } from "./field-draft";
import type { FieldEditorData } from "./fields-editor";
import { SETTINGS_MODULES } from "./fields-model";

const active = ({ fields }: EffectiveModuleDefinition) =>
  fields.filter((field) => field.lifecycle === "active");

/** The modules with lookups to `module` and what a rollup can read of them. */
async function relatedModules(ctx: OrgContext, module: string): Promise<RelatedModule[]> {
  if (NO_ROLLUP_MODULES.has(module)) return [];
  const port = fixtureCustomizationPort();
  const found = await Promise.all(
    [...Object.values(SETTINGS_MODULES), ...(await madeModuleNames(ctx))]
      .filter(canRollUp)
      .map(async (name) => {
        const fields = active(await port.readEffective(ctx.orgId, name));
        const dependents = rollupDependents(fields, name);
        return {
          module: name,
          links: fields
            .filter(
              (field) => field.dataType === "lookup" && lookupTargetModules(field).includes(module),
            )
            .map((field) => field.apiName),
          fields: fields.filter((field) => !dependents.has(field.apiName)),
        };
      }),
  );
  return found.filter(({ links }) => links.length);
}

/** The subforms of the module itself, whose rows a field can add up. */
const ownSubforms = (module: string, effective: EffectiveModuleDefinition): RelatedModule[] =>
  active(effective)
    .filter(isSubform)
    .map(({ apiName, label, subform }) => ({
      ...{ module, links: [apiName], subform: label },
      fields: subform.columns.map(columnField),
    }));

/** The states belong to the address fields and are too many for a list of choices. */
const setChoices = (sets: GlobalSets | undefined): SetChoice[] =>
  [...(sets?.values() ?? [])]
    .filter(({ id }) => id !== STATE_SET)
    .map((set) => ({ id: set.id, name: set.name, options: setOptions(set) }));

/** What the field dialog needs; undefined when the module has no layout to edit. */
export async function loadFieldEditor(
  ctx: OrgContext,
  module: string,
): Promise<{ effective: EffectiveModuleDefinition; editor?: FieldEditorData }> {
  const port = fixtureCustomizationPort();
  const effective = await port.readEffective(ctx.orgId, module);
  const layout = effective.layouts[0];
  if (!layout) return { effective };
  const [related, members, health, closed] = await Promise.all([
    relatedModules(ctx, module),
    listMembers(ctx),
    healthSettings(ctx),
    closedFields(ctx, module),
  ]);
  return {
    effective,
    editor: {
      revision: schemaRevision(effective),
      layout,
      health: health.enabled,
      fields: active(effective),
      closed: active(effective).flatMap(({ id, apiName }) => (closed.has(apiName) ? [id] : [])),
      retired: [...port.retiredFields(ctx.orgId, module)],
      sets: setChoices(port.globalSets(ctx.orgId)),
      related: [...ownSubforms(module, effective), ...related],
      users: members
        .map(({ userId, name, email }) => ({ id: userId, name: name || email }))
        .sort((a, b) => a.name.localeCompare(b.name, "tr")),
    },
  };
}
