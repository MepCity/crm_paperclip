import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import type { MailSendingRefusal } from "./recipient-policy";
import { normalizeMailAddress } from "./service";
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

/**
 * Ends what waits to be sent when the organization stops writing to people, so that a later
 * change of the setting sends nothing old. `except` keeps what goes only to the trial address.
 */
export async function failWaitingMail(tx: Transaction, organizationId: string, except?: string) {
  const reason: MailSendingRefusal =
    except === undefined ? "mail_sending_closed" : "recipient_not_allowed";
  await tx.execute(sql`
    UPDATE mail_outbox o SET status = 'failed', last_error = ${reason}
    WHERE o.organization_id = ${organizationId} AND o.status = 'queued'
      ${
        except === undefined
          ? sql``
          : sql`AND EXISTS (SELECT FROM mail_messages m,
              jsonb_array_elements(m.to_list || m.cc_list || m.bcc_list) AS person
            WHERE m.organization_id = o.organization_id AND m.id = o.message_id
              AND lower(btrim(person->>'address')) <> ${normalizeMailAddress(except)})`
      }`);
}
