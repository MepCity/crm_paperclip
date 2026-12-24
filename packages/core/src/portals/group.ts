import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { PARTNER_CONTACTS } from "../records/partners";
import type { Transaction } from "../tenancy/types";
import type { PortalContact, PortalContactReader } from "./contacts";

interface Login {
  organizationId: string;
  portalId: string;
  recordModule: string;
  recordId: string;
  userTypeId: string | null;
}

/**
 * The group a login belongs to at this moment; null means that it may not use the portal. A
 * customer has the group it was invited to. A partner has the group of the program its company is
 * in, or of its tier there, as long as the contact, the company, its place in the program and the
 * program itself are live and active (ADR 0047), and partner management is installed (ADR 0059).
 */
export async function portalGroupOf(
  tx: Transaction,
  login: Login,
  contacts: PortalContactReader,
): Promise<{ groupId: string; contact: PortalContact } | null> {
  const partner = login.recordModule === PARTNER_CONTACTS;
  const { organizationId: orgId, portalId, userTypeId } = login;
  const contact = await contacts(orgId, login.recordId, partner ? PARTNER_CONTACTS : "Contacts");
  if (!contact) return null;
  if (partner) {
    const groupId = contact.companyId
      ? await partnerGroup(tx, orgId, portalId, contact.companyId)
      : null;
    return groupId ? { groupId, contact } : null;
  }
  if (!userTypeId) return null;
  const [row] = await tx
    .select({ id: schema.portalUserTypes.id })
    .from(schema.portalUserTypes)
    .where(
      and(
        eq(schema.portalUserTypes.organizationId, orgId),
        eq(schema.portalUserTypes.id, userTypeId),
        eq(schema.portalUserTypes.primaryModule, "Contacts"),
      ),
    );
  return row ? { groupId: row.id, contact } : null;
}

/** The portal group of a partner company, by its place in a program. */
async function partnerGroup(
  tx: Transaction,
  orgId: string,
  portalId: string,
  companyId: string,
): Promise<string | null> {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT groups.id
      FROM partner_memberships members
      JOIN partner_programs programs ON programs.organization_id = members.organization_id
        AND programs.id = members.program_id AND programs.status = 'active'
      JOIN portal_user_types groups ON groups.organization_id = members.organization_id
        AND groups.portal_id = ${portalId} AND groups.program_id = programs.id
        AND groups.tier_id IS NOT DISTINCT FROM
          CASE WHEN programs.portal_by_tier THEN members.tier_id END
      WHERE members.organization_id = ${orgId} AND members.company_id = ${companyId}
        AND members.status = 'active'
        AND EXISTS (SELECT 1 FROM installed_apps apps
          WHERE apps.organization_id = members.organization_id AND apps.app = 'prm')`),
  );
  return row ? String(row.id) : null;
}
