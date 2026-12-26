import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { READY_PATH_FINDER } from "./model";

/** In a file of its own: making an organization does not load the tracking and the records. */
export async function insertReadyPathFinder(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO path_finders (organization_id, name, stages)
    VALUES (${orgId}, ${READY_PATH_FINDER.name}, ${JSON.stringify(READY_PATH_FINDER.stages)}::jsonb)`);
}
