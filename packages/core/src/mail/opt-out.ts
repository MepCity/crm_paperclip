import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { addressSubject } from "../compliance/subject";
import type { RecordData } from "../records/contract";
import { bundleOf } from "../records/fixture/made/store";
import { addressOf, recordStoreOf } from "../records/fixture/people";
import { indexedRows } from "../records/fixture/versioned-map";
import { productionOf, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";

/** The mark on a record that takes its person out of the mailings. */
export const OPT_OUT_FIELD = "Email_Opt_Out";
/** The addresses of a record; one that is out takes every record with the same address along. */
export const ADDRESS_FIELDS = ["Email", "Secondary_Email"] as const;
/** Up to so many addresses are looked up one by one. */
const INDEXED_ADDRESSES = 1_000;
export type OptOutMode = "link" | "manual";

export const addressesOf = (fields: RecordData["fields"]): string[] => [
  ...new Set(ADDRESS_FIELDS.map((name) => addressOf(fields[name])).filter(Boolean)),
];
export const isOut = (fields: RecordData["fields"]): boolean => fields[OPT_OUT_FIELD] === true;

export interface MailedRecord {
  module: string;
  id: string;
  out: boolean;
}

/** Whether records of the module can be marked. */
export const hasOptOut = (module: string): boolean =>
  bundleOf(module)?.metadata.fields.some((field) => field.apiName === OPT_OUT_FIELD) === true;

/** The records with one of these addresses that can be marked, whoever may see them. */
export async function recordsWithAddress(
  ctx: OrgContext,
  addresses: readonly string[],
): Promise<(MailedRecord & { addresses: string[] })[]> {
  const wanted = new Set(addresses.map(addressOf).filter(Boolean));
  const found: (MailedRecord & { addresses: string[] })[] = [];
  if (!wanted.size) return found;
  const store = await recordStoreOf(ctx);
  for (const [module, { records }] of store.modules) {
    if (!hasOptOut(module)) continue;
    // One index for every address; reading all records pays only for a whole mailing.
    const rows =
      wanted.size > INDEXED_ADDRESSES
        ? records.values()
        : new Set(
            [...wanted].flatMap((address) =>
              indexedRows(records, "mail addresses", (row) => addressesOf(row.fields), address),
            ),
          );
    for (const { id, fields } of rows) {
      const held = addressesOf(fields).filter((address) => wanted.has(address));
      if (held.length) found.push({ module, id, out: isOut(fields), addresses: held });
    }
  }
  return found;
}

/** Addresses that asked for no mail, among `addresses`; also those that no record has. */
export async function storedOptOuts(
  ctx: OrgContext,
  addresses: readonly string[],
): Promise<Map<string, OptOutMode>> {
  const bySubject = new Map(
    addresses
      .map(addressOf)
      .flatMap((address): [string, string][] =>
        address ? [[addressSubject(ctx.orgId, address), address]] : [],
      ),
  );
  if (!bySubject.size) return new Map();
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT subject, mode FROM mail_opt_outs
        WHERE organization_id = ${ctx.orgId} AND subject IN
          (SELECT jsonb_array_elements_text(${JSON.stringify([...bySubject.keys()])}::jsonb))`),
    ),
  );
  return new Map(
    rows.map((row) => [bySubject.get(String(row.subject)) ?? "", row.mode as OptOutMode]),
  );
}

/**
 * The addresses that must get no message: those that unsubscribed, and those of a record with the
 * mark. A member of the organization still gets its notices, such as those about an import, but no
 * mass e-mail: a mailing asks with `members`.
 */
export async function optedOutAddresses(
  ctx: OrgContext,
  addresses: readonly string[],
  { members: withMembers = false } = {},
): Promise<string[]> {
  if (!addresses.length) return [];
  // A sandbox has no list of its own to go by: what people asked production for holds in it.
  const production = await productionOf(ctx.orgId);
  const there = production
    ? await optedOutAddresses({ ...ctx, orgId: production }, addresses, { members: withMembers })
    : [];
  const out = new Set((await storedOptOuts(ctx, addresses)).keys());
  for (const record of await recordsWithAddress(ctx, addresses))
    if (record.out) for (const address of record.addresses) out.add(address);
  if (withMembers) return [...new Set([...out, ...there])];
  if (!out.size) return there;
  const members = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT lower(u.email) AS email FROM memberships m
        JOIN users u ON u.id = m.user_id WHERE m.organization_id = ${ctx.orgId}`),
    ),
  );
  for (const { email } of members) out.delete(String(email));
  return [...new Set([...there, ...out])];
}

/** Remembers the wish of an address. False when it was known already. */
export async function storeOptOut(
  ctx: OrgContext,
  address: string,
  mode: OptOutMode,
  linkId: string | null = null,
): Promise<boolean> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO mail_opt_outs (organization_id, subject, mode, link_id)
      VALUES (${ctx.orgId}, ${addressSubject(ctx.orgId, address)}, ${mode}, ${linkId})
      ON CONFLICT DO NOTHING RETURNING subject`),
  );
  return rows.length > 0;
}

export async function removeOptOuts(ctx: OrgContext, addresses: readonly string[]): Promise<void> {
  const subjects = addresses.map((address) => addressSubject(ctx.orgId, address));
  if (!subjects.length) return;
  await withOrg(ctx, (tx) =>
    tx.execute(sql`DELETE FROM mail_opt_outs WHERE organization_id = ${ctx.orgId} AND subject IN
      (SELECT jsonb_array_elements_text(${JSON.stringify(subjects)}::jsonb))`),
  );
}
