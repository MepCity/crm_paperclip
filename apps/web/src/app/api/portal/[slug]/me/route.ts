import { systemOrgContext, withOrg } from "@crm/core";
import { type PortalModules, readPortalModules } from "@crm/core/portals";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { and, eq, schema } from "@crm/db";
import { exemptRoute } from "@/lib/access/route-permission";
import { incentives } from "@/server/incentives";
import { clearedCookie, getPortalAuth, portalHandler, portalJson } from "@/server/portals";

export const dynamic = "force-dynamic";

/** The changed names of the list values in the fields this kind of user may see. */
async function valueNames(orgId: string, modules: PortalModules) {
  // A portal user is no member, so there is no access of one to read with.
  const service = createFixtureRecordService(systemOrgContext(orgId), { system: true });
  const names: Record<string, Record<string, Record<string, string>>> = {};
  for (const [module, config] of Object.entries(modules)) {
    if (!config?.enabled) continue;
    const granted = new Set(config.fields.map(({ apiName }) => apiName));
    const { fields } = await service.getModule(module);
    names[module] = Object.fromEntries(
      fields
        .filter(({ apiName }) => granted.has(apiName))
        .map(({ apiName, picklist = [] }) => [
          apiName,
          Object.fromEntries(
            picklist
              .filter(({ storedValue, displayValue }) => storedValue !== displayValue)
              .map(({ storedValue, displayValue }) => [storedValue, displayValue]),
          ),
        ])
        .filter(([, changed]) => Object.keys(changed as object).length),
    );
  }
  return names;
}

/** Whether the menu of a partner has its commissions. */
const hasCommissions = (orgId: string, contactId: string) =>
  incentives()
    .ofPartner(orgId, contactId)
    .then(
      ({ count }) => count > 0,
      () => false,
    );

export const GET = exemptRoute(
  "portal",
  "Current portal user from the portal session cookie only.",
  portalHandler(async ({ slug, token, ip }) => {
    const result = await getPortalAuth().authenticate(slug, token, { ip });
    if (!result.ok) {
      return portalJson(
        { message: result.message },
        result.status,
        result.status === 401 ? { setCookie: clearedCookie() } : {},
      );
    }
    const p = result.principal;
    const { name, stored } = await withOrg(systemOrgContext(p.orgId), async (tx) => {
      const [portal] = await tx
        .select({ name: schema.portals.name })
        .from(schema.portals)
        .where(and(eq(schema.portals.organizationId, p.orgId), eq(schema.portals.id, p.portalId)));
      const [userType] = await tx
        .select({ modules: schema.portalUserTypes.modules })
        .from(schema.portalUserTypes)
        .where(
          and(
            eq(schema.portalUserTypes.organizationId, p.orgId),
            eq(schema.portalUserTypes.id, p.userTypeId),
          ),
        );
      return { name: portal?.name ?? "", stored: userType?.modules ?? {} };
    });
    const modules = readPortalModules(stored, p.recordModule);

    // Only what the pages show: the group's name and settings are for the organization.
    return portalJson({
      valueNames: await valueNames(p.orgId, modules),
      user: {
        email: p.email,
        name: p.displayName,
        recordId: p.recordId,
        recordModule: p.recordModule,
      },
      portal: { name },
      ...(p.recordModule === "Partner_Contacts" && (await hasCommissions(p.orgId, p.recordId))
        ? { commissions: true }
        : {}),
      userType: {
        modules: Object.fromEntries(
          Object.entries(modules).flatMap(([module, config]) =>
            config?.enabled
              ? [[module, { enabled: true, actions: config.actions, fields: config.fields }]]
              : [],
          ),
        ),
      },
    });
  }),
);
