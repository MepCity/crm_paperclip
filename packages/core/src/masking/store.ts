import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { type MaskingSettings, NO_MASKING } from "./model";

/** The settings as stored; an organization that never opened the page masks nothing. */
export async function readMasking(
  tx: Transaction,
  orgId: string,
  lock = sql``,
): Promise<MaskingSettings> {
  const { rows } = (await tx.execute(
    sql`SELECT enabled, fields, exits, mail, revision FROM field_masking
        WHERE organization_id = ${orgId} ${lock}`,
  )) as unknown as { rows: MaskingSettings[] };
  const row = rows[0];
  return row
    ? {
        enabled: row.enabled,
        fields: row.fields,
        exits: { ...NO_MASKING.exits, ...row.exits },
        mail: row.mail,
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
