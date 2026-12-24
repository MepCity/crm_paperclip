import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";

/** The e-mail template every new organization starts with; migration 0338 gave it to older ones. */
const BIG_DEAL_ALERT = {
  name: "Big Deal Alert",
  subject: "Big deal: ${Deals.Deal_Name}",
  bodyHtml:
    "<p>A big deal needs your attention.</p>" +
    "<p>Deal: ${Deals.Deal_Name}<br>Account: ${Deals.Account_Name}<br>Amount: ${Deals.Amount}<br>" +
    "Stage: ${Deals.Stage}<br>Closing date: ${Deals.Closing_Date}<br>Owner: ${Deals.Owner}</p>",
};

export async function insertReadyEmailTemplate(tx: Transaction, orgId: string, userId: string) {
  const { name, subject, bodyHtml } = BIG_DEAL_ALERT;
  await tx.execute(sql`insert into email_templates
    (organization_id, module, name, subject, body_html, status, visibility, created_by, modified_by)
    values (${orgId}, 'Deals', ${name}, ${subject}, ${bodyHtml}, 'active', 'public', ${userId}, ${userId})`);
}
