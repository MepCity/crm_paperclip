import { systemOrgContext, withOrg } from "@crm/core";
import { resolvePortalSlug } from "@crm/core/portals";
import { and, eq, schema } from "@crm/db";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";
import { visitorLanguage } from "@/lib/public-language";

/**
 * The customer portal speaks the language the admin set on the portal; only when the portal
 * cannot be resolved (unknown or revoked slug) does it fall back to the visitor's browser.
 */
export async function portalLanguage(
  slug: string,
  acceptLanguage: string | null,
  read: (slug: string) => Promise<unknown> = readPortalDefaultLanguage,
): Promise<UiLanguage> {
  let configured: unknown;
  try {
    configured = await read(slug);
  } catch {
    configured = undefined;
  }
  return supportedLanguage(configured) ?? visitorLanguage(acceptLanguage);
}

async function readPortalDefaultLanguage(slug: string): Promise<string | undefined> {
  const resolved = await resolvePortalSlug(slug);
  if (!resolved) return undefined;
  return withOrg(systemOrgContext(resolved.orgId), async (tx) => {
    const [row] = await tx
      .select({ defaultLanguage: schema.portals.defaultLanguage })
      .from(schema.portals)
      .where(
        and(
          eq(schema.portals.organizationId, resolved.orgId),
          eq(schema.portals.id, resolved.portalId),
        ),
      );
    return row?.defaultLanguage;
  });
}
