import { sql } from "drizzle-orm";
import { systemOrgContext, withOrg } from "../tenancy";

const MODULES: Readonly<Record<string, string>> = {
  leads: "Leads",
  contacts: "Contacts",
  accounts: "Accounts",
  deals: "Deals",
};

/**
 * Messages of all mailboxes since a moment with the records they belong to, for counting only:
 * neither subject, text nor owner leaves the database. A message that lies in several mailboxes
 * counts once; a link that nobody confirmed among several candidates is left out.
 */
export async function mailTouches(
  organizationId: string,
  since: Date,
): Promise<{ sent: boolean; refs: { module: string; id: string }[] }[]> {
  const { rows } = await withOrg(systemOrgContext(organizationId), (tx) =>
    tx.execute(sql`
      SELECT bool_or(m.folder = 'sent') AS sent,
             array_agg(DISTINCT l.module || ' ' || l.record_id) AS refs
        FROM mail_messages m
        JOIN mail_links l ON l.organization_id = m.organization_id AND l.message_id = m.id
       WHERE m.organization_id = ${organizationId}
         AND m.folder <> 'draft' AND NOT l.ambiguous
         AND (m.gmail_message_id IS NULL OR (m.folder = 'sent' AND m.provider_message_key <> m.id)
           OR (m.shared_by_owner AND (m.folder = 'sent' OR m.received_for_automation)))
         AND m.at >= ${since.toISOString()}::timestamptz
       GROUP BY coalesce(m.message_id_header, m.id)`),
  );
  return (rows as { sent: boolean; refs: string[] }[]).map(({ sent, refs }) => ({
    sent,
    refs: refs.map((ref) => {
      const [module = "", id = ""] = ref.split(" ");
      return { module: MODULES[module] ?? module, id };
    }),
  }));
}
