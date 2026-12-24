import pg from "pg";
import { createTemplateDatabase, startTestPostgres } from "./testing";

declare module "vitest" {
  export interface ProvidedContext {
    crmAdminUrl: string;
  }
}

type GlobalSetupContext = { provide(key: "crmAdminUrl", value: string): void };

/** Starts one throwaway PostgreSQL for the whole run and prepares the template database. startTestPostgres uses the shared signal-shutdown helper. */
export default async function setup(project: GlobalSetupContext): Promise<() => Promise<void>> {
  const postgres = await startTestPostgres();
  try {
    await createTemplateDatabase(postgres.adminUrl);
    // Roles belong to the whole server: test files that change one at the same time fail, so
    // their passwords are set here and nowhere else.
    const admin = new pg.Client({ connectionString: postgres.adminUrl });
    await admin.connect();
    await admin
      .query(
        `alter role crm_app password 'test-runtime'; alter role crm_owner password 'test-owner';
         alter role crm_auth password 'test-auth'`,
      )
      .finally(() => admin.end());
  } catch (error) {
    await postgres.stop();
    throw error;
  }
  project.provide("crmAdminUrl", postgres.adminUrl);
  return () => postgres.stop();
}
