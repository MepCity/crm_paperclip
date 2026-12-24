import { listMembers, type OrgContext, userNameMap } from "@crm/core";
import { offeredFields } from "@crm/core/apps";
import { type EffectiveModuleDefinition, schemaRevision } from "@crm/core/customization";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import type { RulesPageData } from "./rule-parts";

/** The definition of a module with what both rule pages need, and the API name of a field id. */
export async function loadRulesPage(
  ctx: OrgContext,
  module: string,
  /** What the page sets up besides the rules in the definition of the module. */
  used: unknown = null,
): Promise<{
  effective: EffectiveModuleDefinition;
  page: RulesPageData;
  name: (id: string) => string;
}> {
  const [effective, members, names] = await Promise.all([
    fixtureCustomizationPort().readEffective(ctx.orgId, module),
    listMembers(ctx),
    userNameMap(ctx),
  ]);
  const { validationRules, layoutRules, fieldDependencies } = effective;
  const offered = await offeredFields(ctx, module, effective.fields, [
    ...[validationRules, layoutRules, fieldDependencies],
    used,
  ]);
  const apiNames = new Map(effective.fields.map((field) => [field.id, field.apiName]));
  return {
    effective,
    name: (id) => apiNames.get(id) ?? id,
    page: {
      revision: schemaRevision(effective),
      // Fields of the organization keep the label it gave them, in every language.
      fields: offered.map((field) => ({
        ...field,
        custom: !field.id.startsWith("field:"),
      })),
      users: members
        .map(({ userId, name, email }) => ({ id: userId, name: name || email }))
        .sort((a, b) => a.name.localeCompare(b.name, "tr")),
      names: Object.fromEntries(names),
    },
  };
}
