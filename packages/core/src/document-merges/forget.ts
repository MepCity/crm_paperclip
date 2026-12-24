import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";

/**
 * Ends every merge of the organization when a person is erased. A letter can name people through a
 * linked record, so its list of records does not say who is in it. The files go with the next pass
 * of the server, and a run that is still writing stops because its row is gone.
 */
export const forgetMerges = (tx: Transaction, orgId: string) =>
  tx.execute(sql`DELETE FROM document_merges WHERE organization_id = ${orgId}`);
