import type { OrgContext } from "@crm/core";
import {
  assertTerritoriesWithin,
  getAccessSnapshot,
  groupsWithTerritory,
  listMemberRoles,
  listRoles,
} from "@crm/core/access";
import { organizationZone } from "@crm/core/automation";
import { TerritoryService } from "@crm/core/records/territory-service";
import { getCustomizationCoordinator } from "./customization";

/** `roleName` gives the names that territories made from roles get. */
export const territories = (
  ctx: OrgContext,
  roleName: (name: string) => string = (name) => name,
): TerritoryService =>
  new TerritoryService(ctx, {
    access: getAccessSnapshot,
    schema: getCustomizationCoordinator(),
    people: async () => {
      const [members, roles] = await Promise.all([listMemberRoles(ctx), listRoles(ctx)]);
      return { members, roles: roles.map((role) => ({ ...role, name: roleName(role.name) })) };
    },
    guard: (change) => assertTerritoriesWithin(ctx, change),
    groupsWith: (id) => groupsWithTerritory(ctx, id),
    timeZone: () => organizationZone(ctx.orgId),
  });
