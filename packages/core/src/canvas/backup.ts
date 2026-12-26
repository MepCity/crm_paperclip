import { sql } from "drizzle-orm";
import { type OrgContext, withOrg } from "../tenancy";

/** The current designs and what would be needed to reattach their published forms. */
export async function canvasForBackup(ctx: OrgContext) {
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT to_jsonb(d) - 'organization_id' AS design,
        coalesce((SELECT jsonb_agg(to_jsonb(v) - 'organization_id' ORDER BY v.id)
          FROM canvas_template_views v
          WHERE v.organization_id = d.organization_id AND v.template_id = d.id), '[]') AS views,
        coalesce((SELECT jsonb_agg(to_jsonb(a) - 'organization_id' ORDER BY a.profile_id)
          FROM canvas_assignments a
          WHERE a.organization_id = d.organization_id AND a.design_id = d.id), '[]') AS assignments
      FROM canvas_designs d WHERE d.organization_id = ${ctx.orgId} ORDER BY d.id`);
    return rows;
  });
}
