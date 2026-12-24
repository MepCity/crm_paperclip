import { sql } from "drizzle-orm";
import { productionOf, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type MaskingSettings, NO_MASKING } from "./model";

/** The settings as stored; an organization that never opened the page masks nothing. */
export async function readMasking(
  tx: Transaction,
  orgId: string,
  lock = sql``,
): Promise<MaskingSettings> {
  const { rows } = (await tx.execute(
    sql`SELECT enabled, fields, exits, templates, revision FROM field_masking
        WHERE organization_id = ${orgId} ${lock}`,
  )) as unknown as { rows: MaskingSettings[] };
  const row = rows[0];
  return row
    ? {
        enabled: row.enabled,
        fields: row.fields,
        exits: { ...NO_MASKING.exits, ...row.exits },
        templates: row.templates,
        revision: Number(row.revision),
      }
    : NO_MASKING;
}

/** The settings while they mask anything. */
export async function activeMasking(
  tx: Transaction,
  orgId: string,
): Promise<MaskingSettings | undefined> {
  const settings = await readMasking(tx, orgId);
  return settings.enabled && Object.keys(settings.fields).length ? settings : undefined;
}

/**
 * The masks that hold for an organization. A sandbox may hold copies of production's records, so
 * it has none of its own: those of production hold in it as they are at this moment (ADR 0043).
 */
export async function governingMasking(ctx: OrgContext): Promise<MaskingSettings | undefined> {
  const home = (await productionOf(ctx.orgId)) || ctx.orgId;
  return withOrg({ ...ctx, orgId: home }, (tx) => activeMasking(tx, home));
}

/**
 * The masks a person meets in a sandbox, undefined outside of one. Whether they may see a value is
 * decided by their profile in production: inside they could give themselves another.
 */
export async function sandboxMasking(
  ctx: Pick<OrgContext, "orgId" | "userId">,
  profileId: string,
): Promise<{ masking: MaskingSettings | undefined } | undefined> {
  const home = await productionOf(ctx.orgId);
  if (!home) return undefined;
  return withOrg({ ...ctx, orgId: home } as OrgContext, async (tx) => {
    const masking = await activeMasking(tx, home);
    if (!masking) return { masking };
    const { rows } = (await tx.execute(
      sql`SELECT profile_id FROM member_access
          WHERE organization_id = ${home} AND user_id = ${ctx.userId}`,
    )) as unknown as { rows: { profile_id: string }[] };
    const own = rows[0]?.profile_id;
    const fields = Object.fromEntries(
      Object.entries(masking.fields).map(([module, rules]) => [
        module,
        Object.fromEntries(
          Object.entries(rules).map(([field, rule]) => [
            field,
            { ...rule, profiles: own && rule.profiles.includes(own) ? [profileId] : [] },
          ]),
        ),
      ]),
    );
    return { masking: { ...masking, fields } };
  });
}

/** Whether templates carry the masks for everybody, also for people who may see the values. */
export const masksTemplates = async (ctx: OrgContext): Promise<boolean> =>
  (await governingMasking(ctx))?.templates ?? false;
