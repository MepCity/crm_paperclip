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
