import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createDb } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { recordWriteObserver } from "@/lib/records";

/** Records as the application stores them, with whoever hears of a write also after a crash. */
export async function storeRecords(): Promise<() => Promise<void>> {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  const db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
      writeObserver: (actor, origin) => recordWriteObserver(actor, origin),
    }),
  );
  return async () => {
    installRecordPersistence(undefined);
    await db.$client.end();
  };
}
