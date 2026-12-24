import { listOrganizationIds, organizationOwner } from "@crm/core";
import { processingRestrictions } from "@crm/core/compliance";
import {
  createRecordPersistence,
  installRecordPersistence,
  recordStoreFromEnvironment,
  recoverPendingWrites,
} from "@crm/core/records/persistence";
import { installRecordRestrictions } from "@crm/core/records/restrictions";
import { installSharerAccess } from "@crm/core/records/sharer-access";
import { memberSnapshot } from "./record-sharing";
import { recordWriteObserver } from "./records";

/** Synthetic records are a development aid; the end-to-end runner asks for them explicitly. */
export function demoRecordsEnabled(env: Record<string, string | undefined>): boolean {
  return env.CRM_DEMO_RECORDS ? env.CRM_DEMO_RECORDS === "1" : env.NODE_ENV !== "production";
}

/** Returns what finishes the writes the last process left; call it once the database is ready. */
export function installApplicationRecordPersistence(): () => void {
  const repository = recordStoreFromEnvironment();
  installRecordPersistence(
    createRecordPersistence({
      repository,
      demoRecords: demoRecordsEnabled(process.env),
      firstUser: async (ctx) => (await organizationOwner(ctx.orgId)) ?? ctx.userId,
      writeObserver: (actor, origin) => recordWriteObserver(actor, origin),
    }),
  );
  installRecordRestrictions(processingRestrictions);
  installSharerAccess(memberSnapshot);
  // Not awaited: requests are served meanwhile and open their organization themselves.
  return () => void recoverPendingWrites({ repository, organizations: listOrganizationIds });
}
