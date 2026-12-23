/** `pnpm db:migrate`: applies the missing migrations of this version, as the owner of the tables. */
import { runOwnerMigrations } from "@crm/db/migrate";
import { loadLocalSettings } from "./installation/settings";

loadLocalSettings();
try {
  const { applied, skipped } = await runOwnerMigrations(process.env.DATABASE_MIGRATION_URL);
  for (const name of applied) console.log(`applied ${name}`);
  console.log(`db:migrate: ${applied.length} applied, ${skipped.length} were applied before`);
} catch (error) {
  const { message, code } = error as { message?: string; code?: string };
  console.error(`db:migrate failed: ${message || code || error}`);
  process.exitCode = 1;
}
