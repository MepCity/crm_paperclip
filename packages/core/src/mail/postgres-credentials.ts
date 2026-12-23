import { sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import { systemOrgContext, withOrg } from "../tenancy";
import type { CredentialStore } from "./connectors/gmail/gmail-connector";

/**
 * What signs a mailbox in, in PostgreSQL. The connector seals it with the secret box before it
 * comes here, the table refuses anything unsealed, and it goes with its mailbox.
 */
export function createPostgresCredentialStore(organizationId: string): CredentialStore {
  const query = (statement: ReturnType<typeof sql>) =>
    withOrg(systemOrgContext(organizationId), (tx) => tx.execute(statement));
  const box = (ref: string) => sql`(SELECT id FROM mail_mailboxes
    WHERE organization_id = ${organizationId} AND credential_ref = ${ref})`;
  return {
    async get(ref) {
      const { rows } = await query(sql`SELECT sealed FROM mail_credentials
        WHERE organization_id = ${organizationId} AND mailbox_id = ${box(ref)}`);
      return rows[0] ? String(rows[0].sealed) : null;
    },
    async put(ref, sealed) {
      const { rows } = await query(sql`
        INSERT INTO mail_credentials (organization_id, mailbox_id, sealed)
        SELECT organization_id, id, ${sealed} FROM mail_mailboxes
          WHERE organization_id = ${organizationId} AND credential_ref = ${ref}
        ON CONFLICT (organization_id, mailbox_id)
          DO UPDATE SET sealed = excluded.sealed, updated_at = now()
        RETURNING mailbox_id`);
      if (!rows.length) throw new NotFoundError();
    },
    async delete(ref) {
      await query(sql`DELETE FROM mail_credentials
        WHERE organization_id = ${organizationId} AND mailbox_id = ${box(ref)}`);
    },
  };
}
