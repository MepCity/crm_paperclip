import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";

export interface LocalCluster {
  urlFor(database: string): string;
}

/**
 * Connection of the restricted runtime role for a local start. An explicit value always wins.
 * Only the embedded cluster gets a login of its own: a foreign server's roles are not ours to
 * change, and records are never kept in memory only, so the start fails there instead.
 */
export async function localAppUrl(options: {
  explicit: string | undefined;
  cluster: LocalCluster | undefined;
  database: string;
  /** Kept between starts, so parallel starts on one cluster agree on the password. */
  passwordFile: string;
  role?: string;
}): Promise<string> {
  if (options.explicit) return options.explicit;
  if (!options.cluster)
    throw new Error(
      "CRM_DATABASE_URL is required together with DATABASE_URL: records are not kept in memory only (see .env.example)",
    );
  const role = options.role ?? "crm_app";
  try {
    const password = randomBytes(32).toString("hex");
    writeFileSync(options.passwordFile, password, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const password = readFileSync(options.passwordFile, "utf8").trim();
  if (!password) throw new Error(`${options.passwordFile} is empty; delete it and start again`);
  const client = new pg.Client({ connectionString: options.cluster.urlFor("postgres") });
  await client.connect();
  try {
    // Parallel starts would otherwise update the same catalog row at once; released on disconnect.
    await client.query("select pg_advisory_lock(hashtext('local-login'))");
    await client.query(
      `alter role ${client.escapeIdentifier(role)} login password ${client.escapeLiteral(password)}`,
    );
  } finally {
    await client.end();
  }
  const url = new URL(options.cluster.urlFor(options.database));
  url.username = role;
  url.password = password;
  return url.toString();
}
