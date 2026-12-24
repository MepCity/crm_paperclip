import { closedModules, getAccessSnapshot } from "@crm/core/access";
import type { DefinitionMetadata } from "@crm/core/definitions";
import { getPersistentDefinitionPorts } from "@crm/core/definitions/runtime";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { getCustomizationCoordinator } from "@/lib/customization";

export function definitionMetadata(): DefinitionMetadata {
  const metadata = getCustomizationCoordinator()?.metadata ?? fixtureCustomizationPort();
  return {
    readEffective: (orgId, module) => metadata.readEffective(orgId, module),
    closedModules,
  };
}
export function definitionPorts() {
  return getPersistentDefinitionPorts(definitionMetadata(), async (ctx) => {
    const access = await getAccessSnapshot(ctx);
    return access.profileKind === "administrator" || access.permissions.features.reports.manage;
  });
}
