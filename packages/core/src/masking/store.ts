import { sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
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
 * The masks an organization has itself, or the production organization of a sandbox. Both come
 * from one transaction, so a caller that is inside one needs no second connection.
 */
export async function maskingHere(
  tx: Transaction,
  orgId: string,
): Promise<{ masking?: MaskingSettings; sandboxOf?: string }> {
  const { rows } = (await tx.execute(
    sql`SELECT sandbox_of FROM organizations WHERE id = ${orgId}`,
  )) as unknown as { rows: { sandbox_of: string | null }[] };
  const sandboxOf = rows[0]?.sandbox_of;
  if (sandboxOf) return { sandboxOf };
  const masking = await activeMasking(tx, orgId);
  return masking ? { masking } : {};
}

const inProduction = <T>(
  ctx: OrgContext,
  home: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> => withOrg({ ...ctx, orgId: home }, work);

/**
 * The masks that hold for an organization. A sandbox may hold copies of production's records, so
 * it has none of its own: those of production hold in it as they are at this moment (ADR 0043).
 */
export async function governingMasking(ctx: OrgContext): Promise<MaskingSettings | undefined> {
  const { masking, sandboxOf } = await withOrg(ctx, (tx) => maskingHere(tx, ctx.orgId));
  return sandboxOf ? inProduction(ctx, sandboxOf, (tx) => activeMasking(tx, sandboxOf)) : masking;
}

/**
 * The masks a person meets in a sandbox. Whether they may see a value is decided by their profile
 * in production: inside they could give themselves another.
 */
export const sandboxMasking = (
  ctx: OrgContext,
  home: string,
  profileId: string,
): Promise<MaskingSettings | undefined> =>
  inProduction(ctx, home, async (tx) => {
    const masking = await activeMasking(tx, home);
    if (!masking) return undefined;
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
    return { ...masking, fields };
  });

/** Whether templates carry the masks for everybody, also for people who may see the values. */
export const masksTemplates = async (ctx: OrgContext): Promise<boolean> =>
  (await governingMasking(ctx))?.templates ?? false;
