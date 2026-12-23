import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { CustomizationService, type InMemorySchemaCoordinator } from "@crm/core/customization";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "@crm/core/records/fixture/metadata-projection";
import { moduleNameGuard } from "./made-modules";

/** The process-wide coordinator of fields, layouts and record writes (ADR 0011, ADR 0020). */
export const getCustomizationCoordinator = (): InMemorySchemaCoordinator =>
  fixtureSchemaCoordinator();

export function getCustomizationService(ctx: OrgContext): CustomizationService {
  return new CustomizationService(
    ctx,
    fixtureCustomizationPort(),
    true,
    undefined,
    getAccessSnapshot,
    moduleNameGuard(ctx.orgId),
  );
}
