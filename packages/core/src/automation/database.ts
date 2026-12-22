import { createDb, type Database, poolSettingsFromEnv } from "@crm/db";
import { sql } from "drizzle-orm";
import { parseEnv } from "../env";
import { outsideOrg } from "../tenancy";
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

/** A short transaction of its own in one organization. `work` must not wait for a record write. */
export function automationTx<T>(orgId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return outsideOrg(() =>
    automationDb().transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
      return work(tx);
    }),
  );
}
