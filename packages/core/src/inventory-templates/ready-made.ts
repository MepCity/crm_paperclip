import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { INVENTORY_TEMPLATE_MODULES } from "./model";
import { READY_NAMES, standardDefinition } from "./ready";

// Apart from the service, which brings the PDF writer into everything that imports it.
/** Adds the ready templates once per organization. */
export async function ensureReadyTemplates(tx: Transaction, orgId: string): Promise<void> {
  const known = await tx.execute(
    sql`select 1 from inventory_template_ready where organization_id = ${orgId}`,
  );
  if (known.rows.length) return;
  const first = await tx.execute(sql`insert into inventory_template_ready (organization_id)
    values (${orgId}) on conflict do nothing returning organization_id`);
  if (!first.rows.length) return;
  for (const module of INVENTORY_TEMPLATE_MODULES)
    await tx.execute(sql`insert into inventory_templates
      (organization_id, module, name, definition, ready, visibility)
      values (${orgId}, ${module}, ${READY_NAMES[module]},
        ${JSON.stringify(standardDefinition(module))}::jsonb, true, 'public')`);
}
