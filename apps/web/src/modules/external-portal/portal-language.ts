import { systemOrgContext, withOrg } from "@crm/core";
import { resolvePortalSlug } from "@crm/core/portals";
import { and, eq, schema } from "@crm/db";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";
import { visitorLanguage } from "@/lib/public-language";

/** What anybody with the portal's address may know before signing in. */
export interface PortalFace {
  name?: string;
  defaultLanguage?: unknown;
}

/**
 * The customer portal speaks the language the visitor picked on its sign-in page, otherwise the
 * one the admin set on the portal; only when the portal cannot be resolved (unknown or revoked
 * slug) does it fall back to the visitor's browser.
 */
export function portalLanguage(
  face: PortalFace,
  acceptLanguage: string | null,
  chosen?: UiLanguage,
): UiLanguage {
  return chosen ?? supportedLanguage(face.defaultLanguage) ?? visitorLanguage(acceptLanguage);
}

/** Name and language of an active portal; nothing for an unknown or switched-off one. */
export async function readPortalFace(slug: string): Promise<PortalFace> {
  try {
    const resolved = await resolvePortalSlug(slug);
    if (!resolved) return {};
    return await withOrg(systemOrgContext(resolved.orgId), async (tx) => {
      const [row] = await tx
        .select({
          name: schema.portals.name,
          defaultLanguage: schema.portals.defaultLanguage,
          status: schema.portals.status,
        })
        .from(schema.portals)
        .where(
          and(
            eq(schema.portals.organizationId, resolved.orgId),
            eq(schema.portals.id, resolved.portalId),
          ),
        );
      if (!row) return {};
      const { defaultLanguage } = row;
      return row.status === "active" ? { name: row.name, defaultLanguage } : { defaultLanguage };
    });
  } catch (error) {
    console.error("portal: its name and language could not be read", error);
    return {};
  }
}
