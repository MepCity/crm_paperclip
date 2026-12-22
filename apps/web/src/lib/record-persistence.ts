import { organizationOwner } from "@crm/core";
import {
  createRecordPersistence,
  installRecordPersistence,
  recordStoreFromEnvironment,
} from "@crm/core/records/persistence";

/** Synthetic records are a development aid; the end-to-end runner asks for them explicitly. */
export function demoRecordsEnabled(env: Record<string, string | undefined>): boolean {
  return env.CRM_DEMO_RECORDS ? env.CRM_DEMO_RECORDS === "1" : env.NODE_ENV !== "production";
}

export function installApplicationRecordPersistence(): void {
  installRecordPersistence(
    createRecordPersistence({
      repository: recordStoreFromEnvironment(),
      demoRecords: demoRecordsEnabled(process.env),
      firstUser: async (ctx) => (await organizationOwner(ctx.orgId)) ?? ctx.userId,
    }),
  );
}
