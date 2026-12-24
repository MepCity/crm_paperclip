import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import { rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { coveringMasks, withMasks } from "../masking/access";
import type { PortalAdminService, PortalIdentity } from "../portals/admin";
import { type PortalModules, readPortalModules, validatePortalModules } from "../portals/matrix";
import { recordStoreOf } from "../records/fixture/people";
import { linkedId, PARTNER_COMPANIES, PARTNER_CONTACTS, PARTNER_FIELD } from "../records/partners";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { programOf, requirePartnerManager, requireUuid } from "./programs";

/** What the partners of a program, or of one tier of it, see in the portal. */
export interface PartnerPortalGroup {
  /** Null: the group of the whole program. */
  tierId: string | null;
  tier: string;
  modules: PortalModules;
  /** Without one its partners cannot sign in. */
  saved: boolean;
}
export interface PartnerPortalContact {
  id: string;
  name: string;
  email: string;
  company: string;
}
export interface PartnerPortalUser
  extends Pick<PortalIdentity, "id" | "displayName" | "email" | "status" | "lastLoginAt"> {
  company: string;
  /** Whether the group of its company lets it in at this moment. */
  open: boolean;
}
export interface PartnerPortalView {
  portal: { name: string; slug: string; active: boolean } | null;
  byTier: boolean;
  groups: PartnerPortalGroup[];
  users: PartnerPortalUser[];
  /** Contacts of the companies in the program that have no login yet. */
  contacts: PartnerPortalContact[];
}

/** The portal side of a program (ADR 0047); logins are kept by the portal's own service. */
export function createPartnerPortal(admin: Pick<PortalAdminService, "listIdentities">) {
  const portalOf = async (tx: Transaction, orgId: string) =>
    (await tx.select().from(schema.portals).where(eq(schema.portals.organizationId, orgId)))[0];
  const load = async (tx: Transaction, orgId: string, id: string, lock = false) => {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT * FROM partner_programs
        WHERE organization_id = ${orgId} AND id = ${requireUuid(id)} ${lock ? sql`FOR UPDATE` : sql``}`),
    );
    if (!row) throw new NotFoundError();
    return programOf(row);
  };

  return {
    async view(ctx: OrgContext, programId: string): Promise<PartnerPortalView> {
      await requirePartnerManager(ctx);
      const { program, portal, saved, members } = await withOrg(ctx, async (tx) => ({
        program: await load(tx, ctx.orgId, programId),
        portal: await portalOf(tx, ctx.orgId),
        saved: await tx
          .select()
          .from(schema.portalUserTypes)
          .where(
            and(
              eq(schema.portalUserTypes.organizationId, ctx.orgId),
              eq(schema.portalUserTypes.programId, programId),
            ),
          ),
        members: new Map(
          rowsOf(
            await tx.execute(sql`SELECT company_id, tier_id, status FROM partner_memberships
              WHERE organization_id = ${ctx.orgId} AND program_id = ${programId}`),
          ).map((row) => [String(row.company_id), row] as const),
        ),
      }));
      const byTier = program.portalByTier;
      const groups = (byTier ? program.tiers : [null]).map((tier): PartnerPortalGroup => {
        const row = saved.find((one) => one.tierId === (tier?.id ?? null));
        return {
          tierId: tier?.id ?? null,
          tier: tier?.name ?? "",
          modules: row ? readPortalModules(row.modules, PARTNER_CONTACTS) : {},
          saved: Boolean(row),
        };
      });
      const store = await recordStoreOf(ctx);
      const companies = store.modules.get(PARTNER_COMPANIES)?.records;
      const contacts = store.modules.get(PARTNER_CONTACTS)?.records;
      // The page has no way to lift a mask, so everybody gets it here.
      const masks = coveringMasks(await getAccessSnapshot(ctx), PARTNER_CONTACTS, true);
      const companyOf = (contactId: string) =>
        linkedId(contacts?.get(contactId)?.fields[PARTNER_FIELD], PARTNER_COMPANIES);
      const nameOf = (companyId: string) =>
        String(companies?.get(companyId)?.fields.Partner_Company_Name ?? "");
      const identities = portal ? await admin.listIdentities(ctx) : [];
      const known = new Set(identities.map((one) => one.recordId));
      return {
        portal: portal
          ? { name: portal.name, slug: portal.slug, active: portal.status === "active" }
          : null,
        byTier,
        groups,
        users: identities.flatMap((one) => {
          const company = companyOf(one.recordId);
          const member = company ? members.get(company) : undefined;
          if (!company || !member) return [];
          const tierId = byTier ? String(member.tier_id) : null;
          return [
            {
              id: one.id,
              displayName: one.displayName,
              email: one.email,
              status: one.status,
              lastLoginAt: one.lastLoginAt,
              company: nameOf(company),
              open:
                program.status === "active" &&
                member.status === "active" &&
                Boolean(companies?.has(company)) &&
                groups.some((group) => group.saved && group.tierId === tierId),
            },
          ];
        }),
        contacts: [...(contacts ?? [])]
          .flatMap(([id, row]) => {
            const company = companyOf(id);
            return company && members.has(company) && companies?.has(company) && !known.has(id)
              ? [
                  {
                    id,
                    name: String(row.fields.Full_Name ?? row.fields.Last_Name ?? ""),
                    email: String(withMasks({ Email: row.fields.Email ?? "" }, masks).Email ?? ""),
                    company: nameOf(company),
                  },
                ]
              : [];
          })
          .sort((a, b) => a.name.localeCompare(b.name, "tr")),
      };
    },

    /** One group for the program, or one for each tier; the groups of the other way stay stored. */
    async setByTier(ctx: OrgContext, programId: string, byTier: boolean): Promise<string> {
      await requirePartnerManager(ctx);
      return withOrg(ctx, async (tx) => {
        const program = await load(tx, ctx.orgId, programId, true);
        if (byTier && program.kind !== "tiered")
          throw new ValidationError({ byTier: ["required"] });
        await tx.execute(sql`UPDATE partner_programs SET portal_by_tier = ${byTier === true},
            updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${programId}`);
        return program.name;
      });
    },

    async saveGroup(
      ctx: OrgContext,
      programId: string,
      tierId: string | null,
      input: unknown,
    ): Promise<string> {
      await requirePartnerManager(ctx);
      const modules = validatePortalModules(input, PARTNER_CONTACTS);
      return withOrg(ctx, async (tx) => {
        const program = await load(tx, ctx.orgId, programId, true);
        const portal = await portalOf(tx, ctx.orgId);
        if (!portal)
          throw new ConflictError(errorText("partnerPortalMissing", "Create the portal first."));
        const tier = tierId ? program.tiers.find((one) => one.id === tierId) : null;
        if (tierId && !tier) throw new NotFoundError();
        const name = [program.name, tier?.name].filter(Boolean).join(" / ");
        await tx.execute(sql`INSERT INTO portal_user_types
            (organization_id, portal_id, name, primary_module, program_id, tier_id, modules,
              created_by, updated_by)
          VALUES (${ctx.orgId}, ${portal.id}, ${name}, ${PARTNER_CONTACTS}, ${programId},
            ${tierId}, ${JSON.stringify(modules)}::jsonb, ${ctx.userId}, ${ctx.userId})
          ON CONFLICT (organization_id, program_id, tier_id) WHERE program_id IS NOT NULL
          DO UPDATE SET modules = EXCLUDED.modules, name = EXCLUDED.name,
            updated_by = EXCLUDED.updated_by, updated_at = now()`);
        return name;
      });
    },
  };
}
export type PartnerPortal = ReturnType<typeof createPartnerPortal>;
