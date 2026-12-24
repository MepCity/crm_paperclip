import { systemOrgContext, withOrg } from "@crm/core";
import { type PortalModules, readPortalModules } from "@crm/core/portals";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { and, eq, schema } from "@crm/db";
import { exemptRoute } from "@/lib/access/route-permission";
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
    const details = await withOrg(systemOrgContext(p.orgId), async (tx) => {
      const [portal] = await tx
        .select({
          id: schema.portals.id,
          name: schema.portals.name,
          slug: schema.portals.slug,
          status: schema.portals.status,
          defaultLanguage: schema.portals.defaultLanguage,
        })
        .from(schema.portals)
        .where(and(eq(schema.portals.organizationId, p.orgId), eq(schema.portals.id, p.portalId)));
      const [userType] = await tx
        .select({
          id: schema.portalUserTypes.id,
          name: schema.portalUserTypes.name,
          modules: schema.portalUserTypes.modules,
          settings: schema.portalUserTypes.settings,
        })
        .from(schema.portalUserTypes)
        .where(
          and(
            eq(schema.portalUserTypes.organizationId, p.orgId),
            eq(schema.portalUserTypes.id, p.userTypeId),
          ),
        );
      return { portal, userType };
    });

    return portalJson({
      valueNames: await valueNames(
        p.orgId,
        readPortalModules(details?.userType?.modules ?? {}, p.recordModule),
      ),
      user: {
        email: p.email,
        name: p.displayName,
        userTypeId: p.userTypeId,
        recordId: p.recordId,
        recordModule: p.recordModule,
      },
      portal: details?.portal ?? null,
      userType: details?.userType ?? null,
    });
  }),
);
