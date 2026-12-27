import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { MAILBOX_DISCONNECTED } from "./types";

/** Queued messages owned by other writers must stop when their delivery mailbox goes away. */
export async function failOrganizationMailboxSends(
  tx: Transaction,
  organizationId: string,
  mailboxId: string,
  changedAddress?: string,
) {
  await tx.execute(sql`
    UPDATE mail_outbox o SET status = 'failed', last_error = ${MAILBOX_DISCONNECTED}
    FROM organization_email_addresses a
    WHERE o.organization_id = ${organizationId} AND a.organization_id = o.organization_id
      AND a.id = o.organization_address_id AND a.delivery_mailbox_id = ${mailboxId}
      AND o.status = 'queued'
      ${changedAddress === undefined ? sql`` : sql`AND a.verified_mailbox_address <> lower(${changedAddress})`}`);
}
