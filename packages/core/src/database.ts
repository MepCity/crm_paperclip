import { createDb, type Database, poolSettingsFromEnv } from "@crm/db";
import { parseEnv } from "./env";

let shared: Database | undefined;
let reserved: Database | undefined;

/** Process-wide database handle, created from `DATABASE_URL` on first use. */
export function getDb(): Database {
  shared ??= createDb(parseEnv(process.env).DATABASE_URL);
  return shared;
}

/**
 * The time of the database, for a moment that is compared with others: the clocks of the servers
 * differ. Give the transaction that is open, if there is one.
 */
export async function databaseNow(db: Pick<Database, "execute"> = getDb()): Promise<Date> {
  const { rows } = await db.execute("SELECT clock_timestamp() AS now");
  return new Date(rows[0]?.now as string | Date);
}

/**
 * A few connections for work the organization's record writes wait for. Requests can hold every
 * shared connection while they wait for such a write, so it must not need one of those.
 */
export function getReservedDb(): Database {
  reserved ??= createDb(parseEnv(process.env).DATABASE_URL, {
    ...poolSettingsFromEnv(process.env),
    max: 2,
  });
  return reserved;
}
