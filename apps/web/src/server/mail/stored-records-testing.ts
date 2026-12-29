import { type OrgContext, withOrg } from "@crm/core";
import { organizationSenderId } from "@crm/core/mail/sender-name";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createDb, sql } from "@crm/db";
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

/** An address of the organization that goes out through the mailbox of this member. */
export async function organizationSender(ctx: OrgContext, address: string): Promise<string> {
  const id = crypto.randomUUID();
  await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO organization_email_addresses (organization_id, id, display_name,
        address_normalized, status, idempotency_key, created_by, delivery_mailbox_id,
        verified_mailbox_address)
      SELECT ${ctx.orgId}, ${id}, 'Office', ${address}, 'verified', ${id}, ${ctx.userId}, id,
        lower(address) FROM mail_mailboxes
      WHERE organization_id = ${ctx.orgId} AND owner_user_id::text = ${ctx.userId}`),
  );
  return organizationSenderId(id);
}
