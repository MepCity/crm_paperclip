import { createDb, type Database, poolSettingsFromEnv } from "@crm/db";
import { sql } from "drizzle-orm";
import { parseEnv } from "../env";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import { joinOrgTransaction, outsideOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";

let shared: Database | undefined;

/**
 * Rules run while the request that triggered them may still hold a connection, so they use a few
 * of their own: waiting for the shared pool there could block every request.
 */
const automationDb = (): Database =>
  (shared ??= createDb(parseEnv(process.env).DATABASE_URL, {
    ...poolSettingsFromEnv(process.env),
    max: 4,
  }));

/** The zone an organization counts its days in, whatever zone its members work in. */
export function organizationZone(orgId: string): Promise<string> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(sql`SELECT time_zone FROM organizations WHERE id = ${orgId}`);
    return String(rows[0]?.time_zone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  });
}

/**
 * A short transaction of its own in one organization, which jobs put on the queue inside `work`
 * join. `work` must not wait for a record write.
 */
export function automationTx<T>(orgId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return outsideOrg(() =>
    automationDb().transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
      return joinOrgTransaction(tx, orgId, work);
    }),
  );
}
