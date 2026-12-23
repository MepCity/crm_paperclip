import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultMigrationsDir, runMigrations } from "@crm/db/migrate";
import { provisionRuntimeRoles } from "@crm/db/runtime-roles";
import type pg from "pg";
import { stampOf } from "./backup";
import { compareDatabase, connect, listTables, loadTables } from "./database";
import { isEmptyRoot, type StagedRoot, stageFiles } from "./files";
import {
  checkBackup,
  InstallationError,
  type Manifest,
  type RootName,
  type Roots,
  safeRelativePath,
} from "./format";
import { missingKeys } from "./settings";

export interface RestoreOptions {
  /** The folder of one backup. */
  from: string;
  databaseUrl: string;
  roots: Roots;
  env: Record<string, string | undefined>;
  /** Set an installation that holds data aside instead of refusing. Nothing is deleted. */
  replace?: boolean;
  /** Go on although the keys that open stored secrets are gone. */
  withoutKeys?: boolean;
  log?: (line: string) => void;
}
export interface RestoreResult {
  manifest: Manifest;
  /** Where the former data went: a database name and folders. */
  setAside: string[];
  lostKeys: string[];
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}
const databaseOf = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

/** The migrations of the backup, taken from this version of the application. */
async function matchingMigrations(manifest: Manifest): Promise<string[]> {
  const wrong: string[] = [];
  for (const { name, hash } of manifest.migrations) {
    const text =
      safeRelativePath(name) && !name.includes("/")
        ? await readFile(path.join(defaultMigrationsDir, name), "utf8").catch(() => undefined)
        : undefined;
    if (!text || createHash("sha256").update(text).digest("hex") !== hash) wrong.push(name);
  }
  if (wrong.length)
    throw new InstallationError(
      `This version of the application lacks migrations of the backup, or has others under their name: ${wrong.join(", ")}. Restore with the version that made the backup, or a newer one.`,
    );
  return manifest.migrations.map(({ name }) => name);
}

async function databaseState(
  admin: pg.Client,
  url: string,
): Promise<"absent" | "empty" | "in use"> {
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [
    databaseOf(url),
  ]);
  if (!rowCount) return "absent";
  const client = await connect(url);
  try {
    for (const { schema, name } of await listTables(client)) {
      // A migrated database without a single row is still a new one.
      if (name === "crm_migrations") continue;
      const { rows } = await client.query(
        `SELECT 1 FROM ${client.escapeIdentifier(schema)}.${client.escapeIdentifier(name)} LIMIT 1`,
      );
      if (rows.length) return "in use";
    }
    return "empty";
  } finally {
    await client.end();
  }
}

/** Creates the database with the sort order of the old one, so lists keep their order. */
async function createLike(admin: pg.Client, name: string, manifest: Manifest): Promise<void> {
  const { encoding, localeProvider, collate, ctype, locale } = manifest.postgres;
  const text = (value: string) => admin.escapeLiteral(value);
  const rule = locale
    ? `${localeProvider === "icu" ? "ICU_LOCALE" : "BUILTIN_LOCALE"} ${text(locale)}`
    : "";
  try {
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)} TEMPLATE template0
      ENCODING ${text(encoding)} LOCALE_PROVIDER ${localeProvider}
      LC_COLLATE ${text(collate)} LC_CTYPE ${text(ctype)} ${rule}`);
  } catch (error) {
    if ((error as { code?: string }).code !== "42501") throw error;
    throw new InstallationError(
      "The user of DATABASE_URL may not create databases. A restore needs CREATEDB and the rights that the migrations need.",
    );
  }
}

/**
 * Restores a backup into an empty installation. Everything is built and compared next to the
 * target first; only then does it take the target's place, so a restore that fails changes nothing.
 */
export async function restoreInstallation(options: RestoreOptions): Promise<RestoreResult> {
  const log = options.log ?? (() => undefined);
  const { databaseUrl, roots } = options;
  log("Checking the backup");
  const manifest = await checkBackup(options.from);
  const migrations = await matchingMigrations(manifest);
  const lostKeys = missingKeys(manifest.keyChecks, options.env);
  if (lostKeys.length && !options.withoutKeys)
    throw new InstallationError(
      `These settings are missing or have another value than in the backed up installation: ${lostKeys.join(", ")}. Stored secrets cannot be opened without them. Set them in the environment or .env.local, or go on without them with --without-keys.`,
    );

  const target = databaseOf(databaseUrl);
  if (!target || target === "postgres")
    throw new InstallationError("DATABASE_URL must name the database of the application.");
  const stamp = stampOf(new Date()).toLowerCase();
  const staging = `crm_restoring_${stamp}`;
  const former = `crm_before_restore_${stamp}`;
  const names = Object.keys(roots) as RootName[];
  const admin = await connect(withDatabase(databaseUrl, "postgres"));
  const quote = (name: string) => admin.escapeIdentifier(name);

  const checkTarget = async () => {
    const users = await admin.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend'",
      [target],
    );
    if (users.rows[0].n)
      throw new InstallationError(
        "The database is in use. Stop the application, and everything else that is connected, first.",
      );
    const state = await databaseState(admin, databaseUrl);
    const used = [
      ...(state === "in use" ? [`the database ${target}`] : []),
      ...(
        await Promise.all(
          names.map(async (name) =>
            (await isEmptyRoot(roots[name])) ? [] : [`the ${name} folder`],
          ),
        )
      ).flat(),
    ];
    if (used.length && !options.replace)
      throw new InstallationError(
        `The target is not empty: ${used.join(", ")}. Nothing was changed. With --replace the present data is set aside, not deleted.`,
      );
    return state;
  };

  const migrationsDir = await mkdtemp(path.join(tmpdir(), "crm-restore-"));
  const staged: StagedRoot[] = [];
  let created = false;
  try {
    await checkTarget();
    log("Building the database");
    await provisionRuntimeRoles(withDatabase(databaseUrl, "postgres"));
    await createLike(admin, staging, manifest);
    created = true;
    // Only what the backup had: newer migrations run on the restored rows at the next start.
    for (const name of migrations)
      await copyFile(path.join(defaultMigrationsDir, name), path.join(migrationsDir, name));
    const stagingUrl = withDatabase(databaseUrl, staging);
    await runMigrations(stagingUrl, migrationsDir);
    const client = await connect(stagingUrl);
    try {
      await loadTables(client, options.from, manifest);
      log("Comparing the database with the backup");
      const problems = await compareDatabase(client, manifest);
      if (problems.length)
        throw new InstallationError(
          `The restored database differs from the backup:\n${problems.slice(0, 40).join("\n")}`,
        );
    } finally {
      await client.end();
    }

    log("Copying and comparing the files");
    for (const name of names)
      staged.push(
        await stageFiles(
          path.join(options.from, "files", name),
          roots[name],
          manifest.files[name] ?? [],
          stamp,
        ),
      );

    log("Putting the restored installation in place");
    const state = await checkTarget();
    const setAside: string[] = [];
    for (const root of staged) {
      const folder = await root.swap();
      if (folder) setAside.push(folder);
    }
    await admin.query("BEGIN");
    if (state !== "absent")
      await admin.query(`ALTER DATABASE ${quote(target)} RENAME TO ${quote(former)}`);
    await admin.query(`ALTER DATABASE ${quote(staging)} RENAME TO ${quote(target)}`);
    await admin.query("COMMIT");
    created = false;
    if (state === "in use") setAside.push(`database ${former}`);
    // It holds no row; a failure here must not undo a restore that is in place.
    if (state === "empty")
      await admin.query(`DROP DATABASE ${quote(former)}`).catch(() => undefined);
    return { manifest, setAside, lostKeys };
  } catch (error) {
    await admin.query("ROLLBACK").catch(() => undefined);
    for (const root of staged) {
      await root.undo();
      await root.discard();
    }
    if (created)
      await admin
        .query(`DROP DATABASE IF EXISTS ${quote(staging)} WITH (FORCE)`)
        .catch(() => undefined);
    throw error;
  } finally {
    await rm(migrationsDir, { recursive: true, force: true });
    await admin.end().catch(() => undefined);
  }
}
